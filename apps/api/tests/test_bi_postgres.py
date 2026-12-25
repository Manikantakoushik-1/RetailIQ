"""Real database and model parity acceptance for Phase 8."""

# ruff: noqa: F401, F811
import pytest
from test_intelligence_postgres import api, engine, models

from retailiq_api.bi.contract import read_tables
from retailiq_api.bi.export import export
from retailiq_api.data.analytics_contracts import AnalyticsQuery
from retailiq_api.data.database import Database
from retailiq_api.data.read_service import ReadService

pytestmark = pytest.mark.postgres
Q = {"start": "2025-10-01", "end": "2025-12-01"}


@pytest.mark.parametrize("slug", ["retail-churn-demo", "retail-recommendation-demo"])
def test_snapshot_parity(engine, api, tmp_path, slug):
    client, ids = api
    base = f"/api/v1/datasets/{slug}"
    folder = tmp_path / "snapshot"
    result = export(ReadService(Database(engine)), slug, AnalyticsQuery(**Q), folder)
    response = client.get(base + "/analytics/revenue", params=Q)
    assert response.status_code == 200
    for key, actual in response.json()["metrics"].items():
        assert str(result[key]) == str(actual)
    tables = read_tables(folder)
    assert tables["FactSales"]
    assert tables["FactRFM"]
    response = client.get(base + "/customer-segments/summary", params=Q)
    assert response.status_code == 200
    assert len(tables["FactRFM"]) == response.json()["cohort_size"]
    if slug == "retail-churn-demo":
        for kind, table, column in (
            ("churn", "FactChurn", "probability"),
            ("value", "FactValue", "expected_gross"),
        ):
            row = tables[table][0]
            response = client.get(
                base + f"/customers/{row['customer_id']}/{kind}",
                params={"as_of": Q["end"], "model_id": ids[kind]},
            )
            assert response.status_code == 200
            assert float(row[column]) == response.json()["prediction"][column]
        assert not tables["FactRecommendation"]
    else:
        assert not tables["FactChurn"] and not tables["FactValue"]
        row = tables["FactRecommendation"][0]
        response = client.get(
            base + f"/customers/{row['customer_id']}/recommendations",
            params={"model_id": ids["recommendations"]},
        )
        assert response.status_code == 200
        assert row["product_id"] == response.json()["items"][0]["product_id"]
        assert float(row["score"]) == response.json()["items"][0]["score"]
