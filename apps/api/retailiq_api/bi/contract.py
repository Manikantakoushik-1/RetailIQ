"""Portable CSV contract and independent reconciliation; standard library only."""

import csv
import hashlib
import json
import math
import re
import tempfile
from collections import Counter
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path

SCHEMA = {
    "Snapshot": "dataset currency start end timezone generated_at gross_sales return_amount net_revenue sale_orders return_orders transactions line_items units_sold units_returned net_units",
    "DimDate": "day year month month_label",
    "DimCustomer": "customer_id",
    "DimProduct": "product_id product_name category",
    "FactSales": "line_id order_id customer_id product_id day country kind quantity amount",
    "FactRFM": "customer_id recency_days frequency monetary recency_score frequency_score monetary_score segment",
    "FactChurn": "customer_id probability flagged",
    "FactValue": "customer_id expected_gross historical_rate",
    "FactRecommendation": "customer_id product_id rank score mode",
    "ModelStatus": "kind status model_id as_of horizon lookback scored_customers",
}
SCHEMA = {name: columns.split() for name, columns in SCHEMA.items()}
# Conservative 15 significant-digit envelope for Power Query text conversion.
MONEY_MAX = Decimal("99999999999.9999")
MAX_LINES = 250_000
MAX_DIM = 100_000
MAX_SCORED = 20_000
MAX_REC = 10_000
MODEL_KINDS = ("churn", "value", "recommendations")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def decimal(value):
    result = Decimal(str(value))
    require(result.is_finite(), "Nonfinite monetary value")
    return result


def money(value):
    result = decimal(value)
    require(abs(result) <= MONEY_MAX, "Power BI monetary precision budget exceeded")
    require(result == result.quantize(Decimal("0.0001")), "Expected four-place money")
    return format(result, ".4f")


def label(value):
    # Protect conventional spreadsheet consumers too; never open raw exports in Excel.
    value = "" if value is None else str(value)
    return "'" + value if value.lstrip().startswith(("=", "+", "-", "@")) else value


def days(start, end):
    require(0 < (end - start).days <= 366, "Invalid reporting window")
    return [
        (day.isoformat(), day.year, day.month, day.strftime("%Y-%m"))
        for i in range((end - start).days)
        for day in [start + timedelta(days=i)]
    ]


def totals(rows):
    gross = returned = Decimal(0)
    sold = returned_units = 0
    sales, returns = set(), set()
    count = 0
    for row in rows:
        amount = decimal(row["amount"])
        require(amount >= 0, "Negative line amount")
        units = int(row["quantity"])
        require(units > 0, "Invalid quantity")
        count += 1
        if row["kind"] == "sale":
            gross += amount
            sold += units
            sales.add(row["order_id"])
        elif row["kind"] == "return":
            returned += amount
            returned_units += units
            returns.add(row["order_id"])
        else:
            raise ValueError("Invalid transaction kind")
    require(not sales.intersection(returns), "Conflicting order kinds")
    money(gross + returned)  # bound any signed subtotal, not merely the net total
    return {
        "gross_sales": money(gross),
        "return_amount": money(returned),
        "net_revenue": money(gross - returned),
        "sale_orders": len(sales),
        "return_orders": len(returns),
        "transactions": len(sales) + len(returns),
        "line_items": count,
        "units_sold": sold,
        "units_returned": returned_units,
        "net_units": sold - returned_units,
    }


def unique(rows, *keys):
    values = {tuple(row[key] for key in keys) for row in rows}
    require(len(values) == len(rows), f"Duplicate key: {', '.join(keys)}")
    return values


def midranks(values):
    counts = Counter(values)
    before = 0
    result = {}
    for key, n in sorted(counts.items()):
        result[key] = 5 * (2 * before + n) // (2 * len(values)) + 1
        before += n
    return result


def segment(r, f, m):
    if r >= 4:
        if f >= 4:
            return "champions" if m >= 4 else "recent_repeat"
        return "recent_buyers"
    if r <= 2:
        if m >= 4:
            return "less_recent_high_value"
        return "less_recent_repeat" if f >= 4 else "less_recent_buyers"
    return "mid_recency_repeat" if f >= 4 else "mid_recency"


def verify_tables(tables):
    require(set(tables) == set(SCHEMA), "Unexpected tables")
    require(len(tables["Snapshot"]) == 1, "Exactly one dataset snapshot required")
    snapshot = tables["Snapshot"][0]
    start, end = (date.fromisoformat(snapshot[key]) for key in ("start", "end"))
    require(snapshot["timezone"] == "UTC", "Expected UTC")
    require(re.fullmatch("[A-Z]{3}", snapshot["currency"]), "Invalid currency")
    require(
        tables["DimDate"]
        == [dict(zip(SCHEMA["DimDate"], map(str, row))) for row in days(start, end)],
        "Date dimension mismatch",
    )
    customers = unique(tables["DimCustomer"], "customer_id")
    products = unique(tables["DimProduct"], "product_id")
    require(all(key[0] for key in customers | products), "Blank dimension key")
    require(("0",) in customers, "Missing anonymous customer key")
    sales = tables["FactSales"]
    unique(sales, "line_id")
    require(len(sales) <= MAX_LINES, "Line budget exceeded")
    orders = {}
    for row in sales:
        identity = (row["kind"], row["customer_id"], row["day"], row["country"])
        require(orders.setdefault(row["order_id"], identity) == identity, "Order grain mismatch")
        require(start.isoformat() <= row["day"] < end.isoformat(), "Date outside window")
    require(
        all((row["customer_id"],) in customers for row in sales),
        "Unknown sales customer",
    )
    require(all((row["product_id"],) in products for row in sales), "Unknown sales product")
    expected = totals(sales)
    for key, value in expected.items():
        require(decimal(snapshot[key]) == decimal(value), f"Summary mismatch: {key}")
    for name in ("FactRFM", "FactChurn", "FactValue", "FactRecommendation"):
        rows = tables[name]
        keys = ("customer_id", "product_id") if name == "FactRecommendation" else ("customer_id",)
        unique(rows, *keys)
        require(all((row["customer_id"],) in customers for row in rows), "Unknown customer")
    require(
        all((row["product_id"],) in products for row in tables["FactRecommendation"]),
        "Unknown recommended product",
    )
    # Recompute RFM eligibility/frequency/amount/recency independently from sales.
    by_customer = {}
    for row in sales:
        if row["customer_id"] != "0":
            by_customer.setdefault(row["customer_id"], []).append(row)
    eligible = {
        key: rows for key, rows in by_customer.items() if any(r["kind"] == "sale" for r in rows)
    }
    require(len(eligible) == len(tables["FactRFM"]), "RFM cohort mismatch")
    for row in tables["FactRFM"]:
        entries = eligible.get(row["customer_id"])
        require(entries is not None, "Ineligible RFM customer")
        metrics = totals(entries)
        last = max(date.fromisoformat(x["day"]) for x in entries if x["kind"] == "sale")
        require(int(row["frequency"]) == metrics["sale_orders"], "RFM frequency mismatch")
        require(decimal(row["monetary"]) == decimal(metrics["net_revenue"]), "RFM money mismatch")
        require(int(row["recency_days"]) == (end - last).days, "RFM recency mismatch")
        require(
            all(
                1 <= int(row[k]) <= 5
                for k in ("recency_score", "frequency_score", "monetary_score")
            ),
            "Invalid RFM score",
        )
    rfm_rows = tables["FactRFM"]
    if rfm_rows:
        recency = midranks([-int(row["recency_days"]) for row in rfm_rows])
        frequency = midranks([int(row["frequency"]) for row in rfm_rows])
        monetary = midranks([decimal(row["monetary"]) for row in rfm_rows])
        for row in rfm_rows:
            scores = (
                recency[-int(row["recency_days"])],
                frequency[int(row["frequency"])],
                monetary[decimal(row["monetary"])],
            )
            require(
                scores
                == tuple(
                    int(row[key]) for key in ("recency_score", "frequency_score", "monetary_score")
                ),
                "RFM midrank mismatch",
            )
            require(row["segment"] == segment(*scores), "RFM segment mismatch")
    statuses = tables["ModelStatus"]
    unique(statuses, "kind")
    require({row["kind"] for row in statuses} == set(MODEL_KINDS), "Missing model status")
    for status in statuses:
        name = dict(churn="FactChurn", value="FactValue", recommendations="FactRecommendation")[
            status["kind"]
        ]
        rows = tables[name]
        require(status["status"] in ("active", "unavailable"), "Invalid model status")
        if status["status"] == "unavailable":
            require(not rows and not status["model_id"], "Unavailable model has results")
        else:
            require(re.fullmatch("[a-f0-9]{64}", status["model_id"]), "Invalid model version")
            require(date.fromisoformat(status["as_of"]) <= end, "Future model snapshot")
        counted = len({row["customer_id"] for row in rows})
        # A recommendation customer can be evaluated but have zero unseen items.
        if name == "FactRecommendation":
            require(counted <= int(status["scored_customers"]), "Recommendation count mismatch")
            if status["status"] == "active":
                require(
                    int(status["scored_customers"]) == len(eligible),
                    "Recommendation cohort mismatch",
                )
                require(
                    all(row["customer_id"] in eligible for row in rows), "Ineligible recommendation"
                )
        else:
            require(counted == int(status["scored_customers"]), "Model count mismatch")
    for row in tables["FactChurn"]:
        require(
            0 <= float(row["probability"]) <= 1 and row["flagged"] in ("0", "1"), "Invalid churn"
        )
    for row in tables["FactValue"]:
        require(
            all(
                math.isfinite(float(row[k])) and float(row[k]) >= 0
                for k in ("expected_gross", "historical_rate")
            ),
            "Invalid value",
        )
    ranks = {}
    for row in tables["FactRecommendation"]:
        rank, score = int(row["rank"]), float(row["score"])
        require(1 <= rank <= 5 and 0 <= score <= 1, "Invalid recommendation")
        require(row["mode"] in ("personalized", "cold_start"), "Invalid recommendation mode")
        ranks.setdefault(row["customer_id"], []).append(rank)
    require(all(sorted(v) == list(range(1, len(v) + 1)) for v in ranks.values()), "Rank gap")
    return expected


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_tables(folder):
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    require(manifest["version"] == 1, "Unsupported snapshot version")
    require(set(manifest["tables"]) == set(SCHEMA), "Manifest table mismatch")
    tables = {}
    for name, columns in SCHEMA.items():
        path = folder / f"{name}.csv"
        entry = manifest["tables"][name]
        require(sha(path) == entry["sha256"], f"Hash mismatch: {name}")
        with path.open(encoding="utf-8", newline="") as stream:
            reader = csv.DictReader(stream)
            require(reader.fieldnames == columns, f"Header mismatch: {name}")
            rows = list(reader)
        require(len(rows) == entry["rows"], f"Row count mismatch: {name}")
        require(
            all(set(row) == set(columns) and None not in row.values() for row in rows),
            "Malformed row",
        )
        tables[name] = rows
    return tables


def verify(folder):
    return verify_tables(read_tables(Path(folder)))


def publish(folder, tables):
    folder = Path(folder).resolve()
    require(not folder.exists(), "Choose a new snapshot directory; existing output is immutable")
    require(folder.parent.is_dir(), "Create the parent directory first")
    require(set(tables) == set(SCHEMA), "Unexpected tables")
    with tempfile.TemporaryDirectory(prefix=".retailiq-", dir=folder.parent) as temp:
        stage = Path(temp) / "snapshot"
        stage.mkdir()
        manifest = {"version": 1, "tables": {}}
        for name, columns in SCHEMA.items():
            path = stage / f"{name}.csv"
            with path.open("w", encoding="utf-8", newline="") as stream:
                writer = csv.writer(stream, lineterminator="\n")
                writer.writerow(columns)
                count = 0
                for row in tables[name]:
                    require(len(row) == len(columns), f"Wrong row width: {name}")
                    writer.writerow(row)
                    count += 1
            manifest["tables"][name] = {"rows": count, "sha256": sha(path)}
        (stage / "manifest.json").write_text(
            json.dumps(manifest, indent=2) + "\n", encoding="utf-8"
        )
        result = verify(stage)
        require(not folder.exists(), "Output appeared during export")
        stage.rename(folder)
    return result
