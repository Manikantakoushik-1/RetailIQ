"""Integration against real transactions and activated, validated churn artifacts."""

# ruff: noqa: F401, F811
from decimal import Decimal

import pytest
from test_intelligence_postgres import api, engine, models

from retailiq_api.ml import registry
from retailiq_api.ml.workflow import DEMO_SLUG
from retailiq_api.recommendations.workflow import DEMO_SLUG as REC_SLUG

pytestmark = pytest.mark.postgres
BASE = f"/api/v1/datasets/{DEMO_SLUG}"
PATH = BASE + "/business-insights"
Q = {"start": "2025-10-01", "end": "2025-12-01"}


def read(client, url, params):
    response = client.get(url, params=params)
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    return response.json()


def test_report_reconciles_to_analytics_and_predictions(api):
    client, ids = api
    report = read(client, PATH, Q)
    assert report["current"] == read(client, BASE + "/analytics/summary", Q)["metrics"]
    prior = {"start": report["previous_start"], "end": Q["start"]}
    assert report["previous"] == read(client, BASE + "/analytics/summary", prior)["metrics"]
    customers = read(client, BASE + "/analytics/customers", Q)
    assert report["identified_customers"] == customers["identified_sale_customers"]
    assert report["repeat_customers"] == customers["repeat_sale_customers"]
    assert report["repeat_ratio"] == customers["repeat_customer_rate"]
    assert report["rule_version"] == "business-insights-v1"
    assert report["first_event_day"] < report["latest_event_day"] == "2025-11-30"
    assert report["comparison"] == "comparable"
    assert report["leading_product"]["gross_share"] == "1.0000"
    churn = report["churn"]
    assert churn["state"] == "ready" and churn["cohort_size"] == 100
    assert churn["evidence"]["model_id"] == ids["churn"]
    assert churn["evidence"]["data_kind"] == "synthetic"
    assert churn["evidence"]["as_of"] == Q["end"]
    predictions = read(
        client,
        BASE + "/churn/predictions",
        {"as_of": Q["end"], "model_id": ids["churn"], "limit": 100},
    )
    assert len(predictions["items"]) == churn["cohort_size"]
    assert churn["evidence"]["flagged"] == sum(p["flagged"] for p in predictions["items"])
    assert (
        Decimal(churn["evidence"]["flagged_share"]) == Decimal(churn["evidence"]["flagged"]) / 100
    )
    assert "customer_id" not in str(report) and "parameters" not in str(report)


def test_country_and_missing_data(api):
    client, _ = api
    report = read(client, PATH, Q | {"country": "Nowhere"})
    assert report["current"]["transactions"] == 0
    assert report["comparison"] == "missing_activity"
    assert report["return_ratio"] is None and report["repeat_ratio"] is None
    assert report["churn"]["state"] == "country_filtered" and report["signals"] == []


def test_historical_and_other_dataset(api):
    client, _ = api
    report = read(client, PATH, {"start": "2025-01-01", "end": "2025-01-04"})
    assert report["churn"]["state"] == "cutoff_not_supported"
    rec = read(client, f"/api/v1/datasets/{REC_SLUG}/business-insights", Q)
    assert rec["dataset_slug"] == REC_SLUG and rec["churn"]["state"] == "not_active"


def test_corrupt_model_does_not_hide_business_metrics(api):
    client, _ = api
    (registry.ROOT / DEMO_SLUG / "active.json").write_text("corrupt secret")
    report = read(client, PATH, Q)
    assert report["churn"] == {"state": "unavailable", "cohort_size": None, "evidence": None}
    assert report["current"]["transactions"] > 0
    assert "secret" not in str(report)


@pytest.mark.parametrize(
    "params",
    [
        {"start": "1900-01-01", "end": "1900-01-02"},
        {"start": "2025-01-01", "end": "2026-12-01"},
        Q | {"extra": "x"},
    ],
)
def test_invalid_query(api, params):
    client, _ = api
    assert client.get(PATH, params=params).status_code == 422


def test_missing_scope_and_read_only(api):
    client, _ = api
    assert client.get("/api/v1/datasets/missing/business-insights", params=Q).status_code == 404
    assert client.post(PATH, params=Q).status_code == 405
