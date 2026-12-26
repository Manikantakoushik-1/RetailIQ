import csv
import json
from decimal import Decimal

import pytest

from retailiq_api.release import __main__ as cli
from retailiq_api.release import prepare as preparation
from retailiq_api.release.evidence import publish_evidence, verify_bundle

HEADER = preparation.SOURCE_HEADERS[0]
SALE = (
    "536365",
    "85123A",
    "White lantern",
    "2",
    "2010-12-01 08:26",
    "2.55",
    "17850",
    "United Kingdom",
)
RETURN = (
    "C536366",
    "85123A",
    "Lantern",
    "-1",
    "2010-12-02 10:00",
    "2.55",
    "17850",
    "United Kingdom",
)


def changed(row=SALE, **kwargs):
    values = dict(zip(HEADER, row, strict=True))
    values.update(kwargs)
    return tuple(values[name] for name in HEADER)


def source(path, *rows, header=HEADER):
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(header)
        writer.writerows(rows)
    return path


def prep(tmp_path, *rows, **kwargs):
    src = source(tmp_path / "source.csv", *rows)
    output = tmp_path / "bundle"
    result = preparation.prepare(
        [src], output, "online-retail", "iso", kwargs.get("scope", "merchandise")
    )
    return output, result


def test_exact_reconciliation_and_duplicate_lines(tmp_path):
    folder, manifest = prep(tmp_path, SALE, SALE, RETURN)
    assert manifest["source_rows"] == 3
    assert manifest["rejected"] == {}
    assert manifest["description_variant_products"] == 1
    metrics = manifest["metrics"]
    assert Decimal(metrics["gross_sales"]) == Decimal("10.20")
    assert Decimal(metrics["return_amount"]) == Decimal("2.55")
    assert Decimal(metrics["net_revenue"]) == Decimal("7.65")
    assert metrics["transactions"] == 2
    assert metrics["line_items"] == 3
    assert metrics["net_units"] == 3
    assert verify_bundle(folder) == manifest
    with (folder / "batch-00001.csv").open() as stream:
        rows = list(csv.DictReader(stream))
    assert len({row["line_id"] for row in rows}) == 3
    assert {row["product_name"] for row in rows} == {"Lantern"}


@pytest.mark.parametrize(
    "change,reason",
    [
        ({"InvoiceNo": "A123456"}, "nonstandard_invoice"),
        ({"StockCode": "POST"}, "non_merchandise_code"),
        ({"Quantity": "0"}, "invalid_quantity"),
        ({"Quantity": "11.5"}, "invalid_quantity"),
        ({"InvoiceNo": "C536365"}, "quantity_cancellation_mismatch"),
        ({"Quantity": "-2"}, "quantity_cancellation_mismatch"),
        ({"UnitPrice": "-1.25"}, "invalid_price"),
        ({"UnitPrice": "1.12345"}, "invalid_price"),
        ({"CustomerID": "unknown"}, "invalid_customer"),
        ({"InvoiceDate": "2010-48-01 08:26"}, "invalid_timestamp"),
        ({"Description": "bad\x00value"}, "invalid_text"),
    ],
)
def test_rejection_accounting(tmp_path, change, reason):
    folder, manifest = prep(tmp_path, SALE, changed(**change))
    assert manifest["rejected"] == {reason: 1}
    assert manifest["metrics"]["line_items"] == 1
    assert verify_bundle(folder) == manifest


@pytest.mark.parametrize(
    "value,fmt,expected",
    [
        ("01/07/2011 12:30", "dmy", "2011-07-01T11:30:00+00:00"),
        ("07/01/2011 12:30", "mdy", "2011-07-01T11:30:00+00:00"),
        ("2010-12-01T08:26:01", "iso", "2010-12-01T08:26:01+00:00"),
    ],
)
def test_explicit_dates(value, fmt, expected):
    assert preparation.parse_local_date(value, fmt) == expected


@pytest.mark.parametrize("value", ["2011-03-27 01:30", "2011-10-30 01:30"])
def test_dst_ambiguity(value):
    with pytest.raises(ValueError, match="ambiguous_or_nonexistent"):
        preparation.parse_local_date(value, "iso")


def test_conflicting_invoice_quarantines_all_eligible_lines(tmp_path):
    folder, manifest = prep(tmp_path, SALE, changed(CustomerID="12345"), RETURN)
    assert manifest["rejected"] == {"conflicting_invoice_metadata": 2}
    assert manifest["metrics"]["line_items"] == 1
    assert verify_bundle(folder) == manifest


def test_anonymous_and_all_scope(tmp_path):
    folder, manifest = prep(tmp_path, changed(CustomerID="", StockCode="POST"), scope="all")
    assert manifest["metrics"]["anonymous_lines"] == 1
    assert manifest["metrics"]["customers"] == 0
    assert verify_bundle(folder) == manifest


def test_two_sheets_and_cross_batch_identity(tmp_path, monkeypatch):
    monkeypatch.setattr(preparation, "MAX_BATCH_ROWS", 1)
    s1 = source(tmp_path / "a.csv", SALE, header=preparation.SOURCE_HEADERS[1])
    s2 = source(tmp_path / "b.csv", RETURN, header=preparation.SOURCE_HEADERS[1])
    a = preparation.prepare([s1, s2], tmp_path / "a", "online-retail-ii", "iso", "all")
    b = preparation.prepare([s1, s2], tmp_path / "b", "online-retail-ii", "iso", "all")
    assert a == b
    assert len(a["batches"]) == 2
    assert verify_bundle(tmp_path / "a") == a
    with pytest.raises(ValueError, match="Duplicate source"):
        preparation.prepare([s1, s1], tmp_path / "c", "online-retail-ii", "iso", "all")


def test_bad_header_and_no_output(tmp_path):
    bad = source(tmp_path / "bad.csv", SALE, header=("bad",))
    out = tmp_path / "bundle"
    with pytest.raises(ValueError, match="source columns"):
        preparation.prepare([bad], out, "online-retail", "iso", "all")
    assert not out.exists()


def test_no_eligible_rows(tmp_path):
    with pytest.raises(ValueError, match="No eligible"):
        prep(tmp_path, changed(Quantity="0"))
    assert not (tmp_path / "bundle").exists()


def test_non_overwrite(tmp_path):
    folder, _ = prep(tmp_path, SALE)
    with pytest.raises(ValueError, match="already exists"):
        preparation.prepare([tmp_path / "source.csv"], folder, "online-retail", "iso", "all")


def test_tampered_batch(tmp_path):
    folder, _ = prep(tmp_path, SALE)
    p = folder / "batch-00001.csv"
    p.write_bytes(p.read_bytes().replace(b"2.5500", b"3.5500"))
    with pytest.raises(ValueError, match="digest"):
        verify_bundle(folder)


@pytest.mark.parametrize(
    "field,value",
    [
        ("dataset_slug", "retail-demo"),
        ("source_rows", 3),
        ("metrics", {"gross_sales": "10000"}),
        ("batches", [{"file": "../danger.csv", "sha256": "a" * 64, "rows": 1}]),
    ],
)
def test_tampered_manifest(tmp_path, field, value):
    folder, manifest = prep(tmp_path, SALE)
    manifest[field] = value
    (folder / "manifest.json").write_text(json.dumps(manifest))
    with pytest.raises(ValueError):
        verify_bundle(folder)


def test_cli_prepare_and_verify(tmp_path, capsys):
    src = source(tmp_path / "src.csv", SALE)
    folder = tmp_path / "bundle"
    assert (
        cli.main(
            [
                "prepare",
                "--source",
                str(src),
                "--output",
                str(folder),
                "--dataset",
                "online-retail",
                "--date-format",
                "iso",
            ]
        )
        == 0
    )
    assert cli.main(["verify-bundle", "--bundle", str(folder)]) == 0
    assert "dataset_slug" in capsys.readouterr().out
    assert cli.main(["verify-bundle", "--bundle", str(tmp_path / "missing")]) == 1
    assert "RELEASE_VERIFICATION_FAILED" in capsys.readouterr().out


def test_evidence_escapes_markup(tmp_path):
    report = {
        "dataset_name": "<script>alert(1)</script>",
        "dataset_slug": "uci-test",
        "currency": "GBP",
        "attribution": "https://example.invalid",
        "source_policy": {"scope": "all"},
        "verified_at": "now",
        "source_rows": 1,
        "batches": 1,
        "rejected": {},
        "metrics": dict(
            gross_sales="1.00",
            net_revenue="1.00",
            line_items=1,
            customers=1,
            products=1,
            transactions=1,
        ),
        "models": {"churn": {"status": "unavailable"}},
        "limitations": ["<bad>"],
    }
    target = tmp_path / "evidence"
    publish_evidence(report, target)
    html = (target / "evidence.html").read_text()
    assert "<script>" not in html and "&lt;script&gt;" in html and "&lt;bad&gt;" in html
    assert json.loads((target / "evidence.json").read_text()) == report
    with pytest.raises(ValueError, match="exists"):
        publish_evidence(report, target)


def test_dataset_header_attribution_guard(tmp_path):
    src = source(tmp_path / "source.csv", SALE, header=preparation.SOURCE_HEADERS[1])
    with pytest.raises(ValueError, match="source columns"):
        preparation.prepare([src], tmp_path / "bundle", "online-retail", "iso", "all")


def test_model_evidence_observed_identity(monkeypatch):
    from types import SimpleNamespace

    from retailiq_api.release import evidence

    class Dump:
        data_kind = "observed"

        def model_dump(self, mode):
            return {"data_kind": self.data_kind, "n": 40}

    model = SimpleNamespace(
        dataset_id="12", currency="GBP", plan=Dump(), test=Dump(), validation=Dump()
    )
    monkeypatch.setattr(evidence.churn_registry, "load", lambda slug: ("id", model))
    monkeypatch.setattr(evidence.value_registry, "load", lambda slug: None)
    monkeypatch.setattr(evidence.recommendation_registry, "load", lambda slug: None)
    result = evidence.model_evidence("uci-test", 12, "GBP")
    assert result["churn"]["status"] == "active"
    assert result["churn"]["test"]["n"] == 40
    assert result["value"]["status"] == "unavailable"
    model.plan.data_kind = "synthetic"
    with pytest.raises(ValueError, match="data-kind"):
        evidence.model_evidence("uci-test", 12, "GBP")
