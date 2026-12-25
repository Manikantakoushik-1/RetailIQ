"""Portable snapshot integrity tests, also runnable with unittest without DB dependencies."""

import csv
import json
import tempfile
import unittest
from datetime import date
from pathlib import Path

from retailiq_api.bi.contract import SCHEMA, days, label, money, publish, sha, verify


def sample():
    tables = {name: [] for name in SCHEMA}
    tables["DimDate"] = days(date(2025, 1, 1), date(2025, 1, 4))
    tables["DimCustomer"] = [("0",), ("10",), ("20",)]
    tables["DimProduct"] = [("1", "Coffee", "Kitchen"), ("2", "Tea", "Kitchen")]
    tables["FactSales"] = [
        ("1", "1", "10", "1", "2025-01-01", "UK", "sale", 2, "10.0000"),
        ("2", "1", "10", "2", "2025-01-01", "UK", "sale", 1, "5.0000"),
        ("3", "2", "10", "1", "2025-01-02", "UK", "return", 1, "5.0000"),
        ("4", "3", "0", "2", "2025-01-03", "", "sale", 1, "2.5000"),
    ]
    tables["Snapshot"] = [
        (
            "demo",
            "GBP",
            "2025-01-01",
            "2025-01-04",
            "UTC",
            "2025-01-04T00:00:00+00:00",
            "17.5000",
            "5.0000",
            "12.5000",
            2,
            1,
            3,
            4,
            4,
            1,
            3,
        )
    ]
    tables["FactRFM"] = [("10", 3, 1, "10.0000", 3, 3, 3, "mid_recency")]
    tables["FactChurn"] = [("10", 0.2, 0)]
    tables["FactValue"] = [("10", 15.0, 12.5)]
    tables["FactRecommendation"] = [("10", "2", 1, 0.5, "personalized")]
    tables["ModelStatus"] = [
        ("churn", "active", "a" * 64, "2025-01-04", 30, 60, 1),
        ("value", "active", "b" * 64, "2025-01-04", 30, 60, 1),
        ("recommendations", "active", "c" * 64, "2025-01-03", "", 60, 1),
    ]
    return tables


class ContractTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.output = Path(self.temp.name) / "snapshot"

    def test_reconciliation_and_immutable_publish(self):
        result = publish(self.output, sample())
        self.assertEqual(result["sale_orders"], 2)
        self.assertEqual(result["net_revenue"], "12.5000")
        self.assertEqual(verify(self.output), result)
        with self.assertRaises(ValueError):
            publish(self.output, sample())
        self.assertEqual(verify(self.output), result)

    def test_bad_summary_not_published(self):
        tables = sample()
        tables["FactSales"][0] = (*tables["FactSales"][0][:-1], "999")
        with self.assertRaisesRegex(ValueError, "Summary mismatch"):
            publish(self.output, tables)
        self.assertFalse(self.output.exists())

    def test_tampered_file_detected(self):
        publish(self.output, sample())
        with (self.output / "FactSales.csv").open("a", encoding="utf-8") as handle:
            handle.write("tampered")
        with self.assertRaisesRegex(ValueError, "Hash mismatch"):
            verify(self.output)

    def test_rehashed_bad_summary_still_detected(self):
        publish(self.output, sample())
        path = self.output / "FactSales.csv"
        with path.open(encoding="utf-8", newline="") as handle:
            rows = list(csv.reader(handle))
        rows[1][-1] = "999"
        with path.open("w", encoding="utf-8", newline="") as handle:
            csv.writer(handle).writerows(rows)
        manifest_path = self.output / "manifest.json"
        manifest = json.loads(manifest_path.read_text())
        manifest["tables"]["FactSales"]["sha256"] = sha(path)
        manifest_path.write_text(json.dumps(manifest))
        with self.assertRaisesRegex(ValueError, "Summary mismatch"):
            verify(self.output)

    def test_missing_product(self):
        tables = sample()
        tables["DimProduct"].pop()
        with self.assertRaisesRegex(ValueError, "Unknown sales product"):
            publish(self.output, tables)

    def test_duplicate_line(self):
        tables = sample()
        tables["FactSales"].append(tables["FactSales"][0])
        with self.assertRaisesRegex(ValueError, "Duplicate key"):
            publish(self.output, tables)

    def test_rfm_frequency_does_not_count_lines(self):
        tables = sample()
        tables["FactRFM"][0] = ("10", 3, 2, "10", 3, 3, 3, "mid_recency")
        with self.assertRaisesRegex(ValueError, "RFM frequency"):
            publish(self.output, tables)

    def test_no_future_models(self):
        tables = sample()
        tables["ModelStatus"][0] = ("churn", "active", "a" * 64, "2025-01-05", 30, 60, 1)
        with self.assertRaisesRegex(ValueError, "Future model"):
            publish(self.output, tables)

    def test_unavailable_models_are_not_zero_predictions(self):
        tables = sample()
        for name in ("FactChurn", "FactValue", "FactRecommendation"):
            tables[name] = []
        tables["ModelStatus"] = [
            (kind, "unavailable", "", "", "", "", 0)
            for kind in ("churn", "value", "recommendations")
        ]
        publish(self.output, tables)
        self.assertEqual(verify(self.output)["transactions"], 3)

    def test_empty_dataset(self):
        tables = sample()
        for name in ("FactSales", "FactRFM", "FactChurn", "FactValue", "FactRecommendation"):
            tables[name] = []
        tables["Snapshot"] = [(*tables["Snapshot"][0][:6], *([0] * 10))]
        tables["ModelStatus"] = [
            (kind, "unavailable", "", "", "", "", 0)
            for kind in ("churn", "value", "recommendations")
        ]
        publish(self.output, tables)
        self.assertEqual(verify(self.output)["net_revenue"], "0.0000")

    def test_money_and_labels(self):
        self.assertEqual(money("0.10"), "0.1000")
        with self.assertRaises(ValueError):
            money("100000000000.0000")
        with self.assertRaises(ValueError):
            money("0.00001")
        with self.assertRaises(ValueError):
            money("NaN")
        self.assertEqual(label("=formula"), "'=formula")
        self.assertEqual(label("ordinary"), "ordinary")

    def test_no_gapped_rank(self):
        tables = sample()
        tables["FactRecommendation"][0] = ("10", "2", 2, 0.5, "personalized")
        with self.assertRaisesRegex(ValueError, "Rank gap"):
            publish(self.output, tables)
