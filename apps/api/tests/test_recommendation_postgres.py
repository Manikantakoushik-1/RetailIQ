# ruff: noqa: F811
from datetime import date

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from test_ingestion_csv import changed, csv_bytes
from test_postgres_foundation import engine as engine

from retailiq_api.data.database import Database
from retailiq_api.data.ingestion import import_file
from retailiq_api.data.ingestion_csv import DatasetSpec, parse_csv
from retailiq_api.data.models import Customer, Dataset
from retailiq_api.factory import create_app
from retailiq_api.recommendations import registry
from retailiq_api.recommendations.repository import rows
from retailiq_api.recommendations.workflow import DEMO_PLAN, DEMO_SLUG, seed_demo, train_dataset

pytestmark = pytest.mark.postgres


@pytest.fixture(scope="module")
def trained(engine):
    db = Database(engine)
    seed_demo(db)
    seed_demo(db)
    return train_dataset(db, DEMO_SLUG, DEMO_PLAN)


@pytest.fixture
def http(settings, engine, monkeypatch, tmp_path):
    monkeypatch.setattr(registry, "ROOT", tmp_path)
    app = create_app(settings)
    with TestClient(app) as client:
        app.state.database = Database(engine)
        yield client


def test_demo(trained):
    assert trained.baskets == 135
    assert len(trained.items) == 15
    assert trained.test.customers == 123
    assert trained.test.cold_start == 3
    assert trained.test.ranking.ndcg > trained.test.popularity.ndcg


def test_metadata_and_rank(http, trained, engine):
    base = f"/api/v1/datasets/{DEMO_SLUG}/recommendations"
    assert http.get(base + "/model").json() == {"model": None}
    mid = registry.publish(trained, activate=True)
    metadata = http.get(base + "/model")
    assert metadata.status_code == 200
    assert metadata.headers["cache-control"] == "no-store"
    assert metadata.json()["model"]["model_id"] == mid
    q = {"model_id": mid}
    popular = http.get(base + "/rank", params=q)
    assert popular.status_code == 200, popular.text
    assert popular.json()["mode"] == "popular"
    items = popular.json()["items"]
    assert len(items) == 5
    product = items[0]["product_id"]
    related = http.get(base + "/rank", params=q | {"product_id": product})
    assert related.status_code == 200, related.text
    assert related.json()["mode"] == "product"
    assert all(i["product_id"] != product for i in related.json()["items"])
    assert related.json()["items"][0]["affinity"]["source_id"] == product
    with engine.connect() as conn:
        cid = conn.scalar(
            select(Customer.id).where(
                Customer.dataset_id == int(trained.dataset_id),
                Customer.external_id == "synthetic-0-0",
            )
        )
    personalized = http.get(base + "/rank", params=q | {"customer_id": cid})
    assert personalized.status_code == 200, personalized.text
    assert personalized.json()["mode"] == "personalized"
    with Database(engine).session() as session:
        history = {
            r[2]
            for r in rows(
                session, int(trained.dataset_id), DEMO_PLAN.start, DEMO_PLAN.observed_through, cid
            )
        }
    assert history.isdisjoint(int(i["product_id"]) for i in personalized.json()["items"])


def test_validation_and_corruption(http, trained):
    base = f"/api/v1/datasets/{DEMO_SLUG}/recommendations"
    mid = registry.publish(trained, activate=True)
    q = {"model_id": mid}
    for params, status in [
        ({"model_id": "a" * 64}, 409),
        (q | {"limit": 21}, 422),
        (q | {"product_id": 1, "customer_id": 1}, 422),
        (q | {"product_id": 2**63}, 422),
        (q | {"customer_id": 2**63 - 1}, 404),
        (q | {"product_id": 2**63 - 1}, 404),
    ]:
        response = http.get(base + "/rank", params=params)
        assert response.status_code == status, response.text
        assert response.json()["error"]["request_id"]
    assert http.get("/api/v1/datasets/absent/recommendations/model").status_code == 404
    (registry.ROOT / DEMO_SLUG / "active.json").write_text("corrupt")
    assert http.get(base + "/model").status_code == 503
    assert http.get(base + "/rank", params=q).status_code == 503
    registry.publish(trained, activate=True)
    assert http.get(base + "/rank", params=q).status_code == 200


def test_boundary_duplicates_returns_and_scope(engine):
    db = Database(engine)

    def line(key, order, stamp, kind="sale"):
        return changed(line_id=key, order_id=order, ordered_at=stamp, kind=kind, quantity="1")

    sample = csv_bytes(
        line("A", "O", "2025-01-01T00:00:00Z"),
        line("B", "O", "2025-01-01T00:00:00Z"),
        line("C", "R", "2025-01-10T00:00:00Z", "return"),
        line("D", "F", "2025-02-01T00:00:00Z"),
    )
    for slug in ("basket-boundary", "basket-other"):
        import_file(
            db, DatasetSpec(slug, "Boundary", "GBP", "UTC"), parse_csv(sample), "basket.csv"
        )
    with db.session() as session:
        did = session.scalar(select(Dataset.id).where(Dataset.slug == "basket-boundary"))
        result = rows(session, did, date(2025, 1, 1), date(2025, 2, 1))
        assert len(result) == 1
        assert len(rows(session, did, date(2025, 2, 1), date(2025, 3, 1))) == 1


def test_cold_start_and_dataset_scope(http, trained, engine):
    from sqlalchemy import insert

    with engine.begin() as conn:
        cid = conn.scalar(
            insert(Customer)
            .values(dataset_id=int(trained.dataset_id), external_id="cold-no-history")
            .returning(Customer.id)
        )
        did = conn.scalar(
            insert(Dataset)
            .values(slug="rec-isolated", name="Other", currency="GBP", source_timezone="UTC")
            .returning(Dataset.id)
        )
        other = conn.scalar(
            insert(Customer).values(dataset_id=did, external_id="other").returning(Customer.id)
        )
    mid = registry.publish(trained, activate=True)
    base = f"/api/v1/datasets/{DEMO_SLUG}/recommendations/rank"
    popular = http.get(base, params={"model_id": mid}).json()
    response = http.get(base, params={"model_id": mid, "customer_id": cid})
    assert response.status_code == 200
    assert response.json()["mode"] == "cold_start"
    assert response.json()["items"] == popular["items"]
    assert http.get(base, params={"model_id": mid, "customer_id": other}).status_code == 404


def test_nonlocal_route_disabled(settings):
    with TestClient(create_app(settings.model_copy(update={"api_host": "0.0.0.0"}))) as client:
        assert client.get(f"/api/v1/datasets/{DEMO_SLUG}/recommendations/model").status_code == 404
