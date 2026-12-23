import csv
import io
import json
from datetime import UTC, datetime
from decimal import Decimal
from unittest.mock import Mock

import pytest

from retailiq_api.data import ingest_cli
from retailiq_api.data.ingestion_csv import HEADER, DatasetSpec, InvalidImport, parse_csv, read_csv

BASE = [
    "L1",
    "O1",
    "C1",
    "P1",
    "Product, with comma",
    "Category",
    "2025-01-01T12:00:00Z",
    "sale",
    "UK",
    "2",
    "1.2345",
]


def csv_bytes(*rows, header=HEADER):
    stream = io.StringIO(newline="")
    writer = csv.writer(stream)
    writer.writerow(header)
    writer.writerows(rows)
    return stream.getvalue().encode("utf-8")


def changed(**fields):
    return [fields.get(name, value) for name, value in zip(HEADER, BASE, strict=True)]


def code(error):
    return error.value.issues[0].code


def test_normalization_bom_quotes_anonymous_and_equivalent_duplicate():
    raw = b"\xef\xbb\xbf" + csv_bytes(
        changed(customer_id="", ordered_at="2025-01-01T13:00:00+01:00", unit_price="1.2"),
        changed(customer_id="", unit_price="1.2000"),
    )
    parsed = parse_csv(raw)
    assert parsed.row_count == 2 and parsed.duplicate_rows == 1 and len(parsed.rows) == 1
    row = parsed.rows[0]
    assert row.customer_id is None and row.product_name == "Product, with comma"
    assert row.ordered_at == datetime(2025, 1, 1, 12, tzinfo=UTC)
    assert row.unit_price == Decimal("1.2")
    assert len(parsed.digest) == len(row.digest) == 64


@pytest.mark.parametrize(
    ("overrides", "expected"),
    [
        ({"line_id": ""}, "INVALID_TEXT"),
        ({"line_id": "a" * 101}, "INVALID_TEXT"),
        ({"product_name": "bad\x01name"}, "INVALID_TEXT"),
        ({"ordered_at": "2025-01-01 12:00:00"}, "INVALID_TIMESTAMP"),
        ({"ordered_at": "2025-02-30T12:00:00Z"}, "INVALID_TIMESTAMP"),
        ({"ordered_at": "2025-01-01T12:00:00+00:60"}, "INVALID_TIMESTAMP"),
        ({"ordered_at": "0001-01-01T00:00:00+01:00"}, "INVALID_TIMESTAMP"),
        ({"quantity": "-1"}, "INVALID_QUANTITY"),
        ({"quantity": "0"}, "INVALID_QUANTITY"),
        ({"quantity": "2147483648"}, "INVALID_QUANTITY"),
        ({"quantity": "1.0"}, "INVALID_QUANTITY"),
        ({"unit_price": "NaN"}, "INVALID_PRICE"),
        ({"unit_price": "1.23456"}, "INVALID_PRICE"),
        ({"unit_price": "100000000000000"}, "INVALID_PRICE"),
        ({"unit_price": "-1"}, "INVALID_PRICE"),
        ({"unit_price": "1e3"}, "INVALID_PRICE"),
        ({"kind": "refund"}, "INVALID_KIND"),
    ],
)
def test_invalid_row(overrides, expected):
    with pytest.raises(InvalidImport) as error:
        parse_csv(csv_bytes(changed(**overrides)))
    assert code(error) == expected
    assert error.value.issues[0].row == 1
    assert error.value.invalid_rows == 1


@pytest.mark.parametrize(
    ("data", "expected"),
    [
        (b"\xff", "INVALID_UTF8"),
        (b"\x00", "INVALID_NUL"),
        (b"other,name\r\n", "INVALID_HEADER"),
        (csv_bytes(), "EMPTY_FILE"),
        (csv_bytes(BASE[:-1]), "COLUMN_COUNT"),
        (csv_bytes(BASE) + b'"unterminated', "MALFORMED_CSV"),
    ],
)
def test_invalid_file(data, expected):
    with pytest.raises(InvalidImport) as error:
        parse_csv(data)
    assert code(error) == expected


@pytest.mark.parametrize(
    ("row", "expected"),
    [
        (changed(quantity="3"), "LINE_ID_CONFLICT"),
        (changed(line_id="L2", country="US"), "ORDER_CONFLICT"),
        (changed(line_id="L2", product_name="Changed"), "PRODUCT_CONFLICT"),
    ],
)
def test_conflicts(row, expected):
    with pytest.raises(InvalidImport) as error:
        parse_csv(csv_bytes(BASE, row))
    assert code(error) == expected
    assert error.value.issues[0].row == 2


def test_limit_and_bounded_issues(monkeypatch, tmp_path):
    import retailiq_api.data.ingestion_csv as module

    monkeypatch.setattr(module, "MAX_BYTES", 10)
    file = tmp_path / "too-large.csv"
    file.write_bytes(b"x" * 100)
    with pytest.raises(InvalidImport) as error:
        read_csv(file)
    assert code(error) == "FILE_TOO_LARGE"
    monkeypatch.setattr(module, "MAX_BYTES", 100_000)
    monkeypatch.setattr(module, "MAX_ROWS", 1)
    with pytest.raises(InvalidImport) as error:
        parse_csv(csv_bytes(BASE, BASE))
    assert code(error) == "TOO_MANY_ROWS"
    monkeypatch.setattr(module, "MAX_ROWS", 100)
    with pytest.raises(InvalidImport) as error:
        parse_csv(csv_bytes(*[changed(quantity="0") for _ in range(25)]))
    assert len(error.value.issues) == 20 and error.value.invalid_rows == 25


@pytest.mark.parametrize(
    ("args", "expected"),
    [
        (("Bad slug", "Demo", "GBP", "UTC"), "INVALID_DATASET_SLUG"),
        (("demo", " Demo", "GBP", "UTC"), "INVALID_DATASET_NAME"),
        (("demo", "Demo", "gbp", "UTC"), "INVALID_CURRENCY"),
        (("demo", "Demo", "GBP", "Invalid/Zone"), "INVALID_TIMEZONE"),
        (("demo", "Demo", "GBP", " UTC"), "INVALID_TIMEZONE"),
    ],
)
def test_invalid_dataset(args, expected):
    with pytest.raises(InvalidImport) as error:
        DatasetSpec(*args)
    assert code(error) == expected


def test_cli_validate_and_bad_file(tmp_path, capsys):
    path = tmp_path / "normal.csv"
    path.write_bytes(csv_bytes(BASE, BASE))
    assert ingest_cli.main(["validate", "--file", str(path)]) == 0
    result = json.loads(capsys.readouterr().out)
    assert result["database_checked"] is False and result["duplicate_rows"] == 1
    path.write_bytes(csv_bytes(changed(quantity="private customer value")))
    assert ingest_cli.main(["validate", "--file", str(path)]) == 2
    output = capsys.readouterr().out
    assert "INVALID_QUANTITY" in output and "private customer value" not in output
    assert ingest_cli.main(["validate", "--file", str(tmp_path / "missing")]) == 1
    assert json.loads(capsys.readouterr().out)["code"] == "FILE_UNAVAILABLE"


def test_cli_database_not_ready(tmp_path, capsys, monkeypatch):
    file = tmp_path / "normal.csv"
    file.write_bytes(csv_bytes(BASE))
    db = Mock()
    db.readiness.return_value = "schema_not_ready"
    monkeypatch.setattr(ingest_cli, "Settings", lambda: None)
    monkeypatch.setattr(ingest_cli.Database, "from_settings", lambda _: db)
    args = [
        "import",
        "--file",
        str(file),
        "--dataset",
        "demo",
        "--name",
        "Demo",
        "--currency",
        "GBP",
        "--source-timezone",
        "UTC",
    ]
    assert ingest_cli.main(args) == 1
    assert json.loads(capsys.readouterr().out)["code"] == "DATABASE_NOT_READY"
    db.close.assert_called_once()
    db.readiness.return_value = "ok"
    monkeypatch.setattr(ingest_cli, "import_file", Mock(side_effect=ValueError("secret")))
    assert ingest_cli.main(args) == 1
    assert "secret" not in capsys.readouterr().out
