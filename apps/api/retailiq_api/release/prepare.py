"""Normalize locally obtained Online Retail CSV files, without loss of repeat lines."""

import csv
import hashlib
import io
import json
import re
import sqlite3
import tempfile
from collections import Counter
from contextlib import closing
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from zoneinfo import ZoneInfo

from ..data.ingestion_csv import HEADER, MAX_BYTES, InvalidImport, clean, read_csv

VERSION = 1
MAX_SOURCE_BYTES = 512 * 1024 * 1024
MAX_SOURCE_ROWS = 1_200_000
MAX_BATCH_ROWS = 10_000
SOURCE_HEADERS = (
    (
        "InvoiceNo",
        "StockCode",
        "Description",
        "Quantity",
        "InvoiceDate",
        "UnitPrice",
        "CustomerID",
        "Country",
    ),
    (
        "Invoice",
        "StockCode",
        "Description",
        "Quantity",
        "InvoiceDate",
        "Price",
        "Customer ID",
        "Country",
    ),
)
DATE_FORMATS = {
    "iso": ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M"),
    "dmy": ("%d/%m/%Y %H:%M:%S", "%d/%m/%Y %H:%M"),
    "mdy": ("%m/%d/%Y %H:%M:%S", "%m/%d/%Y %H:%M"),
}
MONEY = re.compile(r"[0-9]{1,14}(?:\.[0-9]{1,4})?")
PRODUCT = re.compile(r"[0-9]{5}[A-Z]{0,4}", re.IGNORECASE)
DATASETS = {
    "online-retail": {
        "url": "https://doi.org/10.24432/C5BW33",
        "name": "UCI Online Retail (filtered historical data)",
    },
    "online-retail-ii": {
        "url": "https://doi.org/10.24432/C5CG6D",
        "name": "UCI Online Retail II (filtered historical data)",
    },
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha256(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        while block := stream.read(1024 * 1024):
            h.update(block)
    return h.hexdigest()


def json_bytes(value):
    return (json.dumps(value, sort_keys=True, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def identity(policy, source_hashes):
    return (
        "uci-"
        + hashlib.sha256(json_bytes({"policy": policy, "sources": source_hashes})).hexdigest()[:32]
    )


def parse_local_date(value, date_format):
    for fmt in DATE_FORMATS[date_format]:
        try:
            naive = datetime.strptime(value.strip(), fmt)
            break
        except ValueError:
            continue
    else:
        raise ValueError("invalid_timestamp")
    if not 1900 <= naive.year <= 2100:
        raise ValueError("invalid_timestamp")
    zone = ZoneInfo("Europe/London")
    candidates = {
        aware.astimezone(UTC)
        for fold in (0, 1)
        if (aware := naive.replace(tzinfo=zone, fold=fold))
        .astimezone(UTC)
        .astimezone(zone)
        .replace(tzinfo=None)
        == naive
    }
    if len(candidates) != 1:
        raise ValueError("ambiguous_or_nonexistent_local_time")
    return candidates.pop().isoformat(timespec="seconds")


def normalized(values, date_format, scope):
    if len(values) != 8:
        raise ValueError("column_count")
    invoice, stock, description, quantity, stamp, price, customer, country = (
        v.strip() for v in values
    )
    # The source has no line identifier; identical-looking lines may be real repeated purchases.
    if not re.fullmatch(r"C?[0-9]{6}", invoice, re.IGNORECASE):
        raise ValueError("nonstandard_invoice")
    invoice = invoice.upper()
    if scope == "merchandise" and not PRODUCT.fullmatch(stock):
        raise ValueError("non_merchandise_code")
    if not re.fullmatch(r"-?[0-9]{1,10}", quantity) or not 1 <= abs(int(quantity)) <= 2_147_483_647:
        raise ValueError("invalid_quantity")
    q = int(quantity)
    if (q < 0) != invoice.startswith("C"):
        raise ValueError("quantity_cancellation_mismatch")
    if not MONEY.fullmatch(price):
        raise ValueError("invalid_price")
    if customer.endswith(".0") and customer[:-2].isdigit():
        customer = customer[:-2]
    if customer and not re.fullmatch(r"[0-9]{5}", customer):
        raise ValueError("invalid_customer")
    try:
        product = clean(stock.upper(), 100, "product_id", None)
        name = clean(description, 500, "product_name", None, False)
        country = clean(country, 100, "country", None, False)
    except InvalidImport:
        raise ValueError("invalid_text") from None
    return (
        invoice,
        customer or "",
        product,
        name or "",
        parse_local_date(stamp, date_format),
        "return" if q < 0 else "sale",
        country or "",
        abs(q),
        format(Decimal(price), ".4f"),
    )


def csv_line(values):
    stream = io.StringIO(newline="")
    csv.writer(stream, lineterminator="\n").writerow(values)
    return stream.getvalue().encode("utf-8")


def stage(db, sources, policy):
    db.executescript("""
        CREATE TABLE rows(seq INTEGER PRIMARY KEY, invoice TEXT, customer TEXT,
            product TEXT, name TEXT, stamp TEXT, kind TEXT, country TEXT,
            quantity INTEGER, price TEXT, signature TEXT);
        CREATE TABLE bad_invoice(invoice TEXT PRIMARY KEY);
    """)
    rejects = Counter()
    total = 0
    for source in sources:
        with source.open(encoding="utf-8-sig", newline="") as stream:
            reader = csv.reader(stream, strict=True)
            require(
                tuple(next(reader, ()))
                == SOURCE_HEADERS[0 if policy["dataset"] == "online-retail" else 1],
                "Unexpected source columns or column order",
            )
            for raw in reader:
                total += 1
                require(total <= MAX_SOURCE_ROWS, "Source row budget exceeded")
                try:
                    row = normalized(raw, policy["date_format"], policy["scope"])
                except ValueError as error:
                    rejects[str(error)] += 1
                    # Invalid rows with a recognizable invoice are individually rejected.
                    continue
                signature = json.dumps((row[1], row[4], row[5], row[6]), ensure_ascii=False)
                db.execute(
                    "INSERT INTO rows VALUES (?,?,?,?,?,?,?,?,?,?,?)", (total, *row, signature)
                )
        db.commit()
    db.execute("CREATE INDEX idx_invoice ON rows(invoice)")
    db.execute("CREATE INDEX idx_product ON rows(product)")
    db.execute(
        "INSERT INTO bad_invoice SELECT invoice FROM rows GROUP BY invoice HAVING min(signature) <> max(signature)"
    )
    conflicts = db.execute("SELECT count(*) FROM rows JOIN bad_invoice USING(invoice)").fetchone()[
        0
    ]
    if conflicts:
        rejects["conflicting_invoice_metadata"] += conflicts
        db.execute("DELETE FROM rows WHERE invoice IN (SELECT invoice FROM bad_invoice)")
    db.execute(
        "CREATE TABLE products AS SELECT product, coalesce(min(nullif(name,'')), '') AS canonical, count(DISTINCT nullif(name,'')) AS variants FROM rows GROUP BY product"
    )
    db.execute("CREATE UNIQUE INDEX idx_canonical_product ON products(product)")
    db.commit()
    return total, rejects


def emit_batches(db, output, slug):
    files = []
    current = bytearray(csv_line(HEADER))
    counts = Counter()
    amounts = {"sale": Decimal(0), "return": Decimal(0)}
    units = Counter()

    def flush():
        if counts["batch"] == 0:
            return
        name = f"batch-{len(files) + 1:05d}.csv"
        path = output / name
        path.write_bytes(current)
        parsed = read_csv(path)
        require(
            len(parsed.rows) == counts["batch"] and parsed.duplicate_rows == 0,
            "Normalized batch invalid",
        )
        files.append({"file": name, "sha256": parsed.digest, "rows": counts["batch"]})
        current[:] = csv_line(HEADER)
        counts["batch"] = 0

    for seq, invoice, customer, product, name, stamp, kind, country, qty, price in db.execute(
        """SELECT seq, invoice, customer, rows.product, canonical, stamp, kind, country, quantity, price
           FROM rows JOIN products USING(product) ORDER BY seq"""
    ):
        encoded = csv_line(
            (
                f"{slug}-{seq:07d}",
                invoice,
                customer,
                product,
                name,
                "",
                stamp,
                kind,
                country,
                qty,
                price,
            )
        )
        if counts["batch"] >= MAX_BATCH_ROWS or len(current) + len(encoded) > MAX_BYTES:
            flush()
        current.extend(encoded)
        counts["batch"] += 1
        counts["accepted"] += 1
        counts["anonymous"] += int(not customer)
        amounts[kind] += Decimal(price) * qty
        units[kind] += qty
    flush()
    require(counts["accepted"] > 0, "No eligible transactions")
    sale_orders, return_orders, customers, products, minimum, maximum = db.execute("""
        SELECT count(DISTINCT CASE WHEN kind='sale' THEN invoice END),
            count(DISTINCT CASE WHEN kind='return' THEN invoice END),
            count(DISTINCT nullif(customer,'')), count(DISTINCT product), min(stamp), max(stamp)
        FROM rows
    """).fetchone()
    metrics = {
        "gross_sales": format(amounts["sale"], ".4f"),
        "return_amount": format(amounts["return"], ".4f"),
        "net_revenue": format(amounts["sale"] - amounts["return"], ".4f"),
        "sale_orders": sale_orders,
        "return_orders": return_orders,
        "transactions": sale_orders + return_orders,
        "line_items": counts["accepted"],
        "units_sold": units["sale"],
        "units_returned": units["return"],
        "net_units": units["sale"] - units["return"],
        "customers": customers,
        "products": products,
        "anonymous_lines": counts["anonymous"],
        "min_timestamp": minimum,
        "max_timestamp": maximum,
    }
    variants = db.execute("SELECT count(*) FROM products WHERE variants > 1").fetchone()[0]
    return files, metrics, variants


def prepare(sources, output, dataset, date_format, scope):
    require(
        dataset in DATASETS and date_format in DATE_FORMATS and scope in ("merchandise", "all"),
        "Invalid source policy",
    )
    require(
        1 <= len(sources) <= (1 if dataset == "online-retail" else 2),
        "Provide one Online Retail CSV or one/two Online Retail II sheets in chronological order",
    )
    sources = [Path(p).resolve() for p in sources]
    require(
        all(p.is_file() and p.suffix.lower() == ".csv" for p in sources),
        "Expected existing CSV files",
    )
    require(
        sum(p.stat().st_size for p in sources) <= MAX_SOURCE_BYTES, "Source byte budget exceeded"
    )
    hashes = [sha256(p) for p in sources]
    require(len(set(hashes)) == len(hashes), "Duplicate source")
    policy = {
        "version": VERSION,
        "dataset": dataset,
        "date_format": date_format,
        "scope": scope,
        "timezone": "Europe/London",
    }
    slug = identity(policy, hashes)
    output = Path(output).resolve()
    require(not output.exists(), "Output directory already exists")
    output.parent.mkdir(parents=True, exist_ok=True)
    # Keep staging database outside the published bundle; publish only after every batch validates.
    with tempfile.TemporaryDirectory(prefix=".retailiq-release-", dir=output.parent) as work:
        temp = Path(work)
        target = temp / "bundle"
        target.mkdir()
        with closing(sqlite3.connect(temp / "staging.sqlite")) as db:
            total, rejects = stage(db, sources, policy)
            files, metrics, variants = emit_batches(db, target, slug)
        require([sha256(p) for p in sources] == hashes, "Source changed during preparation")
        require(
            metrics["line_items"] + sum(rejects.values()) == total, "Source row accounting mismatch"
        )
        manifest = {
            "schema_version": VERSION,
            "source_sha256": hashes,
            "source_rows": total,
            "policy": policy,
            "dataset_slug": slug,
            "dataset_name": DATASETS[dataset]["name"],
            "currency": "GBP",
            "source_timezone": "Europe/London",
            "attribution": DATASETS[dataset]["url"],
            "rejected": dict(sorted(rejects.items())),
            "description_variant_products": variants,
            "metrics": metrics,
            "batches": files,
        }
        (target / "manifest.json").write_bytes(json_bytes(manifest))
        require(not output.exists(), "Output directory already exists")
        target.rename(output)
    return manifest
