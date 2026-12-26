"""Verify local bundles, import resumably, and reconcile real database totals."""

import json
import re
import tempfile
from collections import Counter
from datetime import UTC, datetime
from decimal import Decimal
from html import escape
from pathlib import Path

from sqlalchemy import case, func, select

from ..data.ingestion import import_file
from ..data.ingestion_csv import DatasetSpec, read_csv
from ..data.models import Dataset, ImportBatch, Order, OrderItem
from ..data.read_service import ReadService, require_dataset
from ..ml import registry as churn_registry
from ..recommendations import registry as recommendation_registry
from ..value import registry as value_registry
from .prepare import (
    DATASETS,
    DATE_FORMATS,
    MAX_BATCH_ROWS,
    MAX_SOURCE_ROWS,
    VERSION,
    identity,
    json_bytes,
    require,
)

SHA = re.compile(r"[0-9a-f]{64}")
MANIFEST_KEYS = {
    "schema_version",
    "source_sha256",
    "source_rows",
    "policy",
    "dataset_slug",
    "dataset_name",
    "currency",
    "source_timezone",
    "attribution",
    "rejected",
    "description_variant_products",
    "metrics",
    "batches",
}


def integer(value):
    return type(value) is int and value >= 0


def read_manifest(folder):
    folder = Path(folder).resolve()
    with (folder / "manifest.json").open("rb") as stream:
        raw = stream.read(1_048_577)
    require(len(raw) <= 1_048_576, "Manifest byte budget exceeded")
    manifest = json.loads(raw)
    require(
        isinstance(manifest, dict)
        and set(manifest) == MANIFEST_KEYS
        and manifest["schema_version"] == VERSION,
        "Invalid manifest",
    )
    policy = manifest["policy"]
    require(
        isinstance(policy, dict)
        and set(policy) == {"version", "dataset", "date_format", "scope", "timezone"},
        "Invalid source policy",
    )
    require(
        policy["version"] == VERSION
        and policy["dataset"] in DATASETS
        and policy["date_format"] in DATE_FORMATS
        and policy["scope"] in ("merchandise", "all")
        and policy["timezone"] == "Europe/London",
        "Invalid source policy",
    )
    hashes = manifest["source_sha256"]
    require(
        isinstance(hashes, list)
        and 1 <= len(hashes) <= (1 if policy["dataset"] == "online-retail" else 2)
        and all(isinstance(h, str) and SHA.fullmatch(h) for h in hashes)
        and len(set(hashes)) == len(hashes),
        "Invalid source fingerprints",
    )
    require(
        manifest["dataset_slug"] == identity(policy, hashes)
        and manifest["currency"] == "GBP"
        and manifest["source_timezone"] == "Europe/London"
        and manifest["dataset_name"] == DATASETS[policy["dataset"]]["name"]
        and manifest["attribution"] == DATASETS[policy["dataset"]]["url"],
        "Dataset identity mismatch",
    )
    require(
        integer(manifest["source_rows"]) and 1 <= manifest["source_rows"] <= MAX_SOURCE_ROWS,
        "Invalid source row count",
    )
    require(
        isinstance(manifest["rejected"], dict)
        and all(
            isinstance(k, str) and re.fullmatch(r"[a-z_]+", k) and integer(v)
            for k, v in manifest["rejected"].items()
        ),
        "Invalid rejection summary",
    )
    require(integer(manifest["description_variant_products"]), "Invalid description counter")
    batches = manifest["batches"]
    require(isinstance(batches, list) and 1 <= len(batches) <= MAX_SOURCE_ROWS, "Missing batches")
    for i, batch in enumerate(batches, 1):
        require(
            isinstance(batch, dict)
            and set(batch) == {"file", "sha256", "rows"}
            and batch["file"] == f"batch-{i:05d}.csv"
            and isinstance(batch["sha256"], str)
            and SHA.fullmatch(batch["sha256"])
            and integer(batch["rows"])
            and 1 <= batch["rows"] <= MAX_BATCH_ROWS,
            "Invalid batch descriptor",
        )
    require(len({b["sha256"] for b in batches}) == len(batches), "Duplicate batch digest")
    require(
        sum(b["rows"] for b in batches) + sum(manifest["rejected"].values())
        == manifest["source_rows"],
        "Source accounting mismatch",
    )
    return manifest


def checked_batch(folder, entry):
    path = Path(folder).resolve() / entry["file"]
    require(
        path.resolve().parent == Path(folder).resolve() and not path.is_symlink(),
        "Unexpected batch path",
    )
    parsed = read_csv(path)
    require(
        parsed.digest == entry["sha256"]
        and parsed.row_count == entry["rows"]
        and parsed.duplicate_rows == 0,
        "Batch digest or row count mismatch",
    )
    return parsed


def stamp(value):
    return value.astimezone(UTC).isoformat(timespec="seconds")


def metrics_dict(
    amounts, units, sales, returns, lines, customers, products, anonymous, minimum, maximum
):
    return {
        "gross_sales": format(amounts["sale"], ".4f"),
        "return_amount": format(amounts["return"], ".4f"),
        "net_revenue": format(amounts["sale"] - amounts["return"], ".4f"),
        "sale_orders": sales,
        "return_orders": returns,
        "transactions": sales + returns,
        "line_items": lines,
        "units_sold": units["sale"],
        "units_returned": units["return"],
        "net_units": units["sale"] - units["return"],
        "customers": customers,
        "products": products,
        "anonymous_lines": anonymous,
        "min_timestamp": minimum,
        "max_timestamp": maximum,
    }


def verify_bundle(folder):
    manifest = read_manifest(folder)
    orders, products, customers = {}, {}, set()
    amounts, units = {"sale": Decimal(0), "return": Decimal(0)}, Counter()
    lines = anonymous = previous = 0
    minimum = maximum = None
    for entry in manifest["batches"]:
        for row in checked_batch(folder, entry).rows:
            match = re.fullmatch(re.escape(manifest["dataset_slug"]) + r"-([0-9]{7})", row.line_id)
            require(
                match is not None and previous < int(match[1]) <= manifest["source_rows"],
                "Line identity/order mismatch",
            )
            previous = int(match[1])
            require(
                orders.setdefault(row.order_id, row.order_signature) == row.order_signature,
                "Cross-batch order conflict",
            )
            require(
                products.setdefault(row.product_id, row.product_signature) == row.product_signature,
                "Cross-batch product conflict",
            )
            if row.customer_id is None:
                anonymous += 1
            else:
                customers.add(row.customer_id)
            amounts[row.kind] += row.quantity * row.unit_price
            units[row.kind] += row.quantity
            lines += 1
            ts = stamp(row.ordered_at)
            minimum = ts if minimum is None else min(minimum, ts)
            maximum = ts if maximum is None else max(maximum, ts)
    sales = sum(order[2] == "sale" for order in orders.values())
    expected = metrics_dict(
        amounts,
        units,
        sales,
        len(orders) - sales,
        lines,
        len(customers),
        len(products),
        anonymous,
        minimum,
        maximum,
    )
    require(expected == manifest["metrics"], "Manifest metrics do not reconcile with batches")
    return manifest


def batch_state(session, dataset, manifest, complete):
    expected = {b["sha256"]: b["rows"] for b in manifest["batches"]}
    require(
        (dataset.name, dataset.currency, dataset.source_timezone)
        == (manifest["dataset_name"], manifest["currency"], manifest["source_timezone"]),
        "Existing dataset metadata differs",
    )
    actual = {}
    for batch in session.scalars(select(ImportBatch).where(ImportBatch.dataset_id == dataset.id)):
        require(
            batch.content_sha256 in expected
            and batch.status == "succeeded"
            and batch.accepted_rows == expected[batch.content_sha256]
            and batch.duplicate_rows == batch.rejected_rows == 0,
            "Unexpected existing batch; do not mix imports",
        )
        actual[batch.content_sha256] = batch.accepted_rows
    require(not complete or expected == actual, "Incomplete bundle import")
    return actual


def load_bundle(database, folder):
    manifest = verify_bundle(folder)
    spec = DatasetSpec(
        manifest["dataset_slug"],
        manifest["dataset_name"],
        manifest["currency"],
        manifest["source_timezone"],
    )
    with ReadService(database).snapshot() as session:
        dataset = session.scalar(select(Dataset).where(Dataset.slug == spec.slug))
        if dataset is not None:
            batch_state(session, dataset, manifest, False)
    inserted = replayed = 0
    for entry in manifest["batches"]:
        parsed = checked_batch(folder, entry)
        result = import_file(database, spec, parsed, entry["file"])
        require(result.accepted_rows == entry["rows"], "Unexpected partial batch")
        inserted += result.inserted_rows
        replayed += int(result.replayed)
    return {
        "dataset_slug": spec.slug,
        "inserted_rows": inserted,
        "replayed_batches": replayed,
        "batches": len(manifest["batches"]),
    }


def db_metrics(session, dataset_id):
    sale = Order.kind == "sale"
    returned = Order.kind == "return"
    amount = OrderItem.quantity * OrderItem.unit_price
    query = (
        select(
            func.coalesce(func.sum(amount).filter(sale), 0).label("gross"),
            func.coalesce(func.sum(amount).filter(returned), 0).label("returns"),
            func.count(func.distinct(case((sale, Order.id)))).label("sale_orders"),
            func.count(func.distinct(case((returned, Order.id)))).label("return_orders"),
            func.count(OrderItem.id).label("lines"),
            func.coalesce(func.sum(OrderItem.quantity).filter(sale), 0).label("sold"),
            func.coalesce(func.sum(OrderItem.quantity).filter(returned), 0).label("returned_units"),
            func.count(func.distinct(Order.customer_id)).label("customers"),
            func.count(func.distinct(OrderItem.product_id)).label("products"),
            func.count(OrderItem.id).filter(Order.customer_id.is_(None)).label("anonymous"),
            func.min(Order.ordered_at).label("minimum"),
            func.max(Order.ordered_at).label("maximum"),
        )
        .select_from(OrderItem)
        .join(Order, (OrderItem.dataset_id == Order.dataset_id) & (OrderItem.order_id == Order.id))
        .where(OrderItem.dataset_id == dataset_id)
    )
    result = session.execute(query).mappings().one()
    require(result["lines"] > 0, "Empty persistent dataset")
    return metrics_dict(
        {"sale": Decimal(result["gross"]), "return": Decimal(result["returns"])},
        {"sale": int(result["sold"]), "return": int(result["returned_units"])},
        result["sale_orders"],
        result["return_orders"],
        result["lines"],
        result["customers"],
        result["products"],
        result["anonymous"],
        stamp(result["minimum"]),
        stamp(result["maximum"]),
    )


def model_evidence(slug, dataset_id, currency):
    result = {}
    for kind, registry in (
        ("churn", churn_registry),
        ("value", value_registry),
        ("recommendations", recommendation_registry),
    ):
        artifact = registry.load(slug)
        if artifact is None:
            result[kind] = {"status": "unavailable"}
            continue
        model_id, model = artifact
        require(
            model.dataset_id == str(dataset_id)
            and getattr(model, "currency", currency) == currency
            and model.plan.data_kind == "observed",
            "Active artifact identity/data-kind mismatch",
        )
        metrics = {
            "status": "active",
            "model_id": model_id,
            "plan": model.plan.model_dump(mode="json"),
            "test": model.test.model_dump(mode="json"),
        }
        if hasattr(model, "validation"):
            metrics["validation"] = model.validation.model_dump(mode="json")
        result[kind] = metrics
    return result


def reconcile(database, folder):
    manifest = verify_bundle(folder)
    with ReadService(database).snapshot() as session:
        dataset = require_dataset(session, manifest["dataset_slug"])
        batch_state(session, dataset, manifest, True)
        actual = db_metrics(session, dataset.id)
        require(actual == manifest["metrics"], "Database aggregates differ from source manifest")
        models = model_evidence(dataset.slug, dataset.id, dataset.currency)
    return {
        "schema_version": VERSION,
        "status": "reconciled",
        "dataset_slug": manifest["dataset_slug"],
        "dataset_name": manifest["dataset_name"],
        "currency": manifest["currency"],
        "attribution": manifest["attribution"],
        "source_sha256": manifest["source_sha256"],
        "source_policy": manifest["policy"],
        "source_rows": manifest["source_rows"],
        "rejected": manifest["rejected"],
        "batches": len(manifest["batches"]),
        "metrics": actual,
        "models": models,
        "verified_at": datetime.now(UTC).isoformat(),
        "limitations": [
            "Local source files are user-supplied; fingerprints identify bytes, not authenticity.",
            "Aggregate and batch reconciliation is not a byte-for-byte forensic database audit.",
            "Offline metrics do not establish causal revenue uplift, external validity or production capacity.",
            "Unavailable models have not been evaluated or activated for this dataset.",
        ],
    }


def report_html(report):
    e = escape
    metrics = report["metrics"]
    cards = "".join(
        f'<article class="metric"><span>{e(label)}</span><strong>{e(str(metrics[key]))}</strong></article>'
        for key, label in (
            ("gross_sales", "Gross sales · GBP"),
            ("net_revenue", "Net revenue · GBP"),
            ("line_items", "Accepted lines"),
            ("customers", "Identified customers"),
            ("products", "Products"),
            ("transactions", "Transactions"),
        )
    )
    reject_rows = (
        "".join(
            f"<tr><th scope='row'>{e(key.replace('_', ' '))}</th><td>{value}</td></tr>"
            for key, value in report["rejected"].items()
        )
        or "<tr><td colspan='2'>No rejected rows</td></tr>"
    )
    models = ""
    for name, info in report["models"].items():
        details = (
            e(json.dumps(info, indent=2, ensure_ascii=False))
            if info["status"] == "active"
            else "No active observed-data artifact."
        )
        models += f"<article><h3>{e(name.title())}</h3><p class='status'>{e(info['status'])}</p><pre>{details}</pre></article>"
    limitations = "".join(f"<li>{e(line)}</li>" for line in report["limitations"])
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RetailIQ · Release evidence</title><style>
    :root{{color-scheme:light;--ink:#172440;--muted:#586781;--accent:#4338ca;--border:#dce3ef}}
    *{{box-sizing:border-box}}body{{margin:0;background:#f4f6fa;color:var(--ink);font:16px/1.55 system-ui,sans-serif}}main{{max-width:1100px;margin:auto;padding:clamp(18px,5vw,52px)}}header{{padding:32px;border-radius:18px;background:#172240;color:white}}h1{{font-size:clamp(1.9rem,5vw,2.8rem);line-height:1.15;margin:8px 0 14px}}h2{{margin-top:32px;font-size:1.35rem}}header p{{margin:6px 0;overflow-wrap:anywhere}}.sub{{color:#b0c1eb}}.status{{font-weight:650;color:#166534}}header .status{{color:#a7f3d0}}.grid{{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr));gap:14px}}article,.panel{{background:white;border:1px solid var(--border);border-radius:13px;padding:20px;overflow-wrap:anywhere}}.metric span{{color:var(--muted);display:block;font-size:.86rem}}.metric strong{{font-size:clamp(1.3rem,3vw,1.8rem);font-variant-numeric:tabular-nums;display:block;margin-top:6px}}table{{width:100%;border-collapse:collapse}}th,td{{padding:10px;border-bottom:1px solid var(--border);text-align:left}}td{{font-variant-numeric:tabular-nums}}pre{{white-space:pre-wrap;overflow-wrap:anywhere;font-size:.78rem;background:#f4f6fa;padding:12px;border-radius:8px}}a{{color:#3730a3}}footer{{color:var(--muted);font-size:.9rem;margin-top:24px}}@media print{{body{{background:white}}main{{padding:0}}article{{break-inside:avoid}}}}
    </style></head><body><main><header><p class="sub">RetailIQ / Experiment evidence</p><h1>{e(report["dataset_name"])}</h1><p class="status">Reconciled against PostgreSQL</p><p>{e(report["dataset_slug"])}</p><p class="sub">{e(report["verified_at"])}</p></header>
    <h2>Financial and dataset reconciliation</h2><section class="grid">{cards}</section>
    <h2>Source quality</h2><section class="panel"><p>Source rows: {report["source_rows"]} · Imported batches: {report["batches"]} · Rejected rows: {sum(report["rejected"].values())}</p><table><thead><tr><th>Rejection reason</th><th>Rows</th></tr></thead><tbody>{reject_rows}</tbody></table><p>Scope: {e(report["source_policy"]["scope"])} · <a href="{e(report["attribution"], quote=True)}">Dataset attribution</a></p></section>
    <h2>Model evaluation and baseline results</h2><section class="grid">{models}</section>
    <h2>Limitations</h2><section class="panel"><ul>{limitations}</ul></section><footer>Historical data only. No customer-level records are included.</footer></main></body></html>"""


def publish_evidence(report, output):
    output = Path(output).resolve()
    require(not output.exists(), "Evidence directory already exists")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".retailiq-evidence-", dir=output.parent) as temp:
        folder = Path(temp) / "result"
        folder.mkdir()
        (folder / "evidence.json").write_bytes(json_bytes(report))
        (folder / "evidence.html").write_text(report_html(report), encoding="utf-8")
        require(not output.exists(), "Evidence directory already exists")
        folder.rename(output)
