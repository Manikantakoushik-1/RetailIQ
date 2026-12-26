"""Real registry artifacts, scoped inventory and version-pinned diagnostics."""

# ruff: noqa: F401, F811
import pytest
from test_intelligence_postgres import api, engine, models

from retailiq_api.ml import registry as churn_registry
from retailiq_api.ml.workflow import DEMO_SLUG
from retailiq_api.recommendations.workflow import DEMO_SLUG as REC_SLUG

pytestmark = pytest.mark.postgres
BASE = f"/api/v1/datasets/{DEMO_SLUG}/model-monitoring"
REC = f"/api/v1/datasets/{REC_SLUG}/model-monitoring"


def test_inventory_parity(api):
    client, ids = api
    r = client.get(BASE)
    assert r.status_code == 200, r.text
    assert r.headers["cache-control"] == "no-store"
    body = r.json()
    assert body["dataset_slug"] == DEMO_SLUG
    assert body["currency"] == "GBP"
    assert body["latest_event_day"] == "2025-11-30"
    for kind in ("churn", "value"):
        assert body[kind]["state"] == "active"
        metadata = client.get(BASE.replace("model-monitoring", f"{kind}/model")).json()
        assert body[kind]["model"] == metadata["model"]
        assert body[kind]["model"]["model_id"] == ids[kind]
    assert body["recommendations"] == {"state": "not_active", "model": None}


def test_recommendation_inventory(api):
    client, ids = api
    r = client.get(REC)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["churn"]["state"] == body["value"]["state"] == "not_active"
    assert body["recommendations"]["model"]["model_id"] == ids["recommendations"]


def test_corrupt_artifact_isolated(api):
    client, ids = api
    (churn_registry.ROOT / DEMO_SLUG / "active.json").write_text('{"private":"corrupt"}')
    r = client.get(BASE)
    assert r.status_code == 200, r.text
    assert r.json()["churn"] == {"state": "unavailable", "model": None}
    assert r.json()["value"]["model"]["model_id"] == ids["value"]
    assert "corrupt" not in r.text and "private" not in r.text


@pytest.mark.parametrize("kind", ["churn", "value"])
def test_feature_shift(api, kind):
    client, ids = api
    params = {"kind": kind, "model_id": ids[kind], "as_of": "2025-12-01"}
    r = client.get(BASE + "/feature-shift", params=params)
    assert r.status_code == 200, r.text
    assert r.headers["cache-control"] == "no-store"
    body = r.json()
    assert body["status"] == "ready"
    assert body["cohort_size"] == 100
    assert body["kind"] == kind and body["model_id"] == ids[kind]
    assert body["start"] == "2025-10-02" and body["as_of"] == "2025-12-01"
    assert len(body["features"]) == 3 and "customer_id" not in r.text
    for feature in body["features"]:
        assert feature["standardized_shift"] == pytest.approx(
            (feature["cohort_mean"] - feature["training_mean"]) / feature["training_scale"]
        )
    for change, code in [
        ({"model_id": "f" * 64}, 409),
        ({"as_of": "2025-09-30"}, 422),
        ({"as_of": "2025-12-02"}, 422),
        ({"kind": "recommendations"}, 422),
    ]:
        assert client.get(BASE + "/feature-shift", params=params | change).status_code == code


def test_missing_dataset(api):
    client, _ = api
    assert client.get("/api/v1/datasets/does-not-exist/model-monitoring").status_code == 404


def test_read_only(api):
    client, _ = api
    assert client.post(BASE).status_code == 405
