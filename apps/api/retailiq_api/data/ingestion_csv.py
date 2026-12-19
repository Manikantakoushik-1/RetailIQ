"""Bounded parsing of the version-one normalized retail transaction contract."""

import csv
import hashlib
import io
import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

MAX_BYTES = 8 * 1024 * 1024
MAX_ROWS = 50_000
MAX_ISSUES = 20
HEADER = (
    "line_id",
    "order_id",
    "customer_id",
    "product_id",
    "product_name",
    "category",
    "ordered_at",
    "kind",
    "country",
    "quantity",
    "unit_price",
)
MONEY = re.compile(r"[0-9]{1,14}(?:\.[0-9]{1,4})?")
TIMESTAMP = re.compile(
    r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}"
    r"(?:\.[0-9]{1,6})?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])"
)


@dataclass(frozen=True)
class Issue:
    code: str
    row: int | None = None
    field: str | None = None


class InvalidImport(ValueError):
    def __init__(self, issues: list[Issue], *, invalid_rows: int = 0):
        super().__init__("Import validation failed")
        self.issues = tuple(issues)
        self.invalid_rows = invalid_rows


def fail(code: str, row: int | None = None, field: str | None = None):
    raise InvalidImport([Issue(code, row, field)], invalid_rows=int(row is not None))


def clean(value: str, limit: int, field: str, row: int | None, required: bool = True):
    value = value.strip()
    if (
        (required and not value)
        or len(value) > limit
        or any(ord(char) < 32 or 127 <= ord(char) <= 159 for char in value)
    ):
        fail("INVALID_TEXT", row, field)
    return value or None


@dataclass(frozen=True)
class DatasetSpec:
    slug: str
    name: str
    currency: str
    source_timezone: str

    def __post_init__(self):
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,79}", self.slug):
            fail("INVALID_DATASET_SLUG")
        if clean(self.name, 200, "dataset_name", None) != self.name:
            fail("INVALID_DATASET_NAME")
        if not re.fullmatch(r"[A-Z]{3}", self.currency):
            fail("INVALID_CURRENCY")
        if clean(self.source_timezone, 80, "source_timezone", None) != self.source_timezone:
            fail("INVALID_TIMEZONE")
        try:
            ZoneInfo(self.source_timezone)
        except (ZoneInfoNotFoundError, ValueError):
            fail("INVALID_TIMEZONE")


@dataclass(frozen=True)
class TransactionRow:
    number: int
    line_id: str
    order_id: str
    customer_id: str | None
    product_id: str
    product_name: str | None
    category: str | None
    ordered_at: datetime
    kind: str
    country: str | None
    quantity: int
    unit_price: Decimal

    @property
    def order_signature(self):
        return self.customer_id, self.ordered_at, self.kind, self.country

    @property
    def product_signature(self):
        return self.product_name, self.category

    @property
    def digest(self):
        # Versioned canonical tuple: decimal scale and equivalent timezone offsets normalize.
        values = [
            "retailiq-row-v1",
            self.line_id,
            self.order_id,
            self.customer_id,
            self.product_id,
            self.product_name,
            self.category,
            self.ordered_at.isoformat(),
            self.kind,
            self.country,
            self.quantity,
            format(self.unit_price, ".4f"),
        ]
        return hashlib.sha256(
            json.dumps(values, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        ).hexdigest()


@dataclass(frozen=True)
class ParsedFile:
    digest: str
    row_count: int
    rows: tuple[TransactionRow, ...]
    duplicate_rows: int


def parse_row(values: list[str], number: int) -> TransactionRow:
    if len(values) != len(HEADER):
        fail("COLUMN_COUNT", number)
    fields = dict(zip(HEADER, values, strict=True))

    def field(key, limit, required=True):
        return clean(fields[key], limit, key, number, required)

    stamp = fields["ordered_at"].strip()
    if not TIMESTAMP.fullmatch(stamp):
        fail("INVALID_TIMESTAMP", number, "ordered_at")
    try:
        ordered_at = datetime.fromisoformat(stamp).astimezone(UTC)
    except (ValueError, OverflowError):
        fail("INVALID_TIMESTAMP", number, "ordered_at")
    quantity = fields["quantity"].strip()
    if not re.fullmatch(r"[0-9]{1,10}", quantity) or not 1 <= int(quantity) <= 2_147_483_647:
        fail("INVALID_QUANTITY", number, "quantity")
    price = fields["unit_price"].strip()
    if not MONEY.fullmatch(price):
        fail("INVALID_PRICE", number, "unit_price")
    kind = fields["kind"].strip()
    if kind not in ("sale", "return"):
        fail("INVALID_KIND", number, "kind")
    return TransactionRow(
        number,
        field("line_id", 100),
        field("order_id", 100),
        field("customer_id", 100, False),
        field("product_id", 100),
        field("product_name", 500, False),
        field("category", 150, False),
        ordered_at,
        kind,
        field("country", 100, False),
        int(quantity),
        Decimal(price),
    )


def parse_csv(data: bytes) -> ParsedFile:
    if len(data) > MAX_BYTES:
        fail("FILE_TOO_LARGE")
    try:
        content = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        fail("INVALID_UTF8")
    if "\x00" in content:
        fail("INVALID_NUL")
    reader = csv.reader(io.StringIO(content, newline=""), strict=True)
    issues = []
    invalid = 0
    rows = {}
    orders = {}
    products = {}
    count = duplicates = 0
    try:
        if tuple(next(reader, ())) != HEADER:
            fail("INVALID_HEADER")
        for count, values in enumerate(reader, start=1):
            if count > MAX_ROWS:
                fail("TOO_MANY_ROWS")
            try:
                row = parse_row(values, count)
                if row.line_id in rows:
                    if rows[row.line_id].digest != row.digest:
                        fail("LINE_ID_CONFLICT", count, "line_id")
                    duplicates += 1
                    continue
                if row.order_id in orders and orders[row.order_id] != row.order_signature:
                    fail("ORDER_CONFLICT", count, "order_id")
                if row.product_id in products and products[row.product_id] != row.product_signature:
                    fail("PRODUCT_CONFLICT", count, "product_id")
                rows[row.line_id] = row
                orders[row.order_id] = row.order_signature
                products[row.product_id] = row.product_signature
            except InvalidImport as error:
                invalid += 1
                if len(issues) < MAX_ISSUES:
                    issues.extend(error.issues)
    except csv.Error:
        fail("MALFORMED_CSV", count + 1)
    if not count:
        fail("EMPTY_FILE")
    if issues:
        raise InvalidImport(issues, invalid_rows=invalid)
    return ParsedFile(hashlib.sha256(data).hexdigest(), count, tuple(rows.values()), duplicates)


def read_csv(path: Path) -> ParsedFile:
    # Read at most one byte beyond the limit, even if the file grows while it is read.
    with path.open("rb") as stream:
        return parse_csv(stream.read(MAX_BYTES + 1))
