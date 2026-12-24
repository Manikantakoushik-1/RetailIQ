"""Canonical Phase 7 endpoints: real PostgreSQL and batch/direct parity."""

# ruff: noqa: F811
import pytest
from fastapi.testclient import TestClient
from test_postgres_foundation import engine as engine

from retailiq_api.data.database import Database
from retailiq_api.factory import create_app
from retailiq_api.ml import registry as churn_registry
from retailiq_api.ml.workflow import DEMO_PLAN, DEMO_SLUG, seed_demo
from retailiq_api.ml.workflow import train_dataset as train_churn
from retailiq_api.recommendations import registry as rec_registry
from retailiq_api.recommendations import workflow as rec_workflow
from retailiq_api.value import registry as value_registry
from retailiq_api.value.workflow import train_dataset as train_value

pytestmark = pytest.mark.postgres
BASE = f"/api/v1/datasets/{DEMO_SLUG}"
REC = f"/api/v1/datasets/{rec_workflow.DEMO_SLUG}"
Q = {"start": "2025-10-01", "end": "2025-12-01"}
P = {"as_of": "2025-12-01"}


@pytest.fixture(scope="module")
def models(engine):
    db = Database(engine)
    seed_demo(db)
    rec_workflow.seed_demo(db)
    return (
        train_churn(db, DEMO_SLUG, DEMO_PLAN),
        train_value(db, DEMO_SLUG, DEMO_PLAN),
        rec_workflow.train_dataset(db, rec_workflow.DEMO_SLUG, rec_workflow.DEMO_PLAN),
    )


@pytest.fixture
def api(settings, engine, models, monkeypatch, tmp_path):
    ids = {}
    for name, registry, model in zip(
        ("churn", "value", "recommendations"),
        (churn_registry, value_registry, rec_registry),
        models,
    ):
        monkeypatch.setattr(registry, "ROOT", tmp_path / name)
        ids[name] = registry.publish(model, activate=True)
    app = create_app(settings)
    with TestClient(app) as client:
        app.state.database = Database(engine)
        yield client, ids


def read(client, url, params):
    r = client.get(url, params=params)
    assert r.status_code == 200, r.text
    assert r.headers["cache-control"] == "no-store"
    return r.json()


@pytest.mark.parametrize("kind", ["churn", "value"])
def test_prediction_parity(api, kind):
    client, ids = api
    q = P | {"model_id": ids[kind]}
    page = read(client, BASE + f"/{kind}/predictions", q)
    p = page["items"][0]
    result = read(client, BASE + f"/customers/{p['customer_id']}/{kind}", q)
    assert result["prediction"] == p
    assert result["model_id"] == ids[kind]
    assert result["dataset_slug"] == page["dataset_slug"]
    assert result["as_of"] == page["as_of"]
    assert result["horizon"] == page["horizon"]
    if kind == "value":
        assert result["currency"] == page["currency"]


def test_profile_and_revenue_alias(api):
    client, _ = api
    cid = read(client, BASE + "/customer-features", Q)["items"][0]["customer_id"]
    assert read(client, BASE + f"/customers/{cid}", Q) == read(
        client, BASE + f"/customer-segments/{cid}/profile", Q
    )
    assert read(client, BASE + "/analytics/revenue", Q) == read(
        client, BASE + "/analytics/summary", Q
    )
    assert read(client, BASE + "/analytics/products", Q)["items"]


def test_personalized_parity(api):
    client, ids = api
    cid = read(client, REC + "/customer-features", Q)["items"][0]["customer_id"]
    q = {"model_id": ids["recommendations"]}
    result = read(client, REC + f"/customers/{cid}/recommendations", q)
    assert result.pop("customer_id") == cid
    assert result == read(client, REC + "/recommendations/rank", q | {"customer_id": cid})


@pytest.mark.parametrize("kind", ["churn", "value"])
def test_version_and_cutoff_validation(api, kind):
    client, ids = api
    q = P | {"model_id": ids[kind]}
    cid = read(client, BASE + f"/{kind}/predictions", q)["items"][0]["customer_id"]
    path = BASE + f"/customers/{cid}/{kind}"
    for params, status in [
        (q | {"model_id": "f" * 64}, 409),
        (q | {"as_of": "2025-01-01"}, 422),
        (q | {"cursor": "anything"}, 422),
        (q | {"limit": 1}, 422),
        (q | {"as_of": "2025-12-01T00:00:00"}, 422),
    ]:
        response = client.get(path, params=params)
        assert response.status_code == status, response.text
        assert response.json()["error"]["request_id"]


@pytest.mark.parametrize("kind", ["churn", "value"])
def test_customer_scoping(api, kind):
    client, ids = api
    rec_customer = read(client, REC + "/customer-features", Q)["items"][0]["customer_id"]
    q = P | {"model_id": ids[kind]}
    assert client.get(BASE + f"/customers/{rec_customer}/{kind}", params=q).status_code == 404
    assert client.get(BASE + f"/customers/{2**63}/{kind}", params=q).status_code == 422


def test_recommendation_scope_and_limits(api):
    client, ids = api
    cid = read(client, BASE + "/customer-features", Q)["items"][0]["customer_id"]
    q = {"model_id": ids["recommendations"]}
    assert client.get(REC + f"/customers/{cid}/recommendations", params=q).status_code == 404
    assert (
        client.get(REC + f"/customers/{cid}/recommendations", params=q | {"limit": 21}).status_code
        == 422
    )
    assert (
        client.get(
            REC + f"/customers/{cid}/recommendations", params=q | {"customer_id": cid}
        ).status_code
        == 422
    )


def test_artifact_failure(api):
    client, ids = api
    q = P | {"model_id": ids["churn"]}
    cid = read(client, BASE + "/churn/predictions", q)["items"][0]["customer_id"]
    (churn_registry.ROOT / DEMO_SLUG / "active.json").write_text("corrupt")
    response = client.get(BASE + f"/customers/{cid}/churn", params=q)
    assert response.status_code == 503
    assert response.json()["error"]["request_id"]


def test_unavailable_database(settings):
    with TestClient(create_app(settings)) as client:
        response = client.get(BASE + "/customers/1", params=Q)
        assert response.status_code == 503
        assert response.json()["error"]["request_id"]


def test_nonloopback_routes_not_registered(settings):
    with TestClient(create_app(settings.model_copy(update={"api_host": "0.0.0.0"}))) as client:
        assert client.get(BASE + "/customers/1", params=Q).status_code == 404
        assert client.get(BASE + "/analytics/revenue", params=Q).status_code == 404
