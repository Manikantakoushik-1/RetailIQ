"""Real PostgreSQL training and version-pinned HTTP predictions."""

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
from retailiq_api.data.models import Dataset
from retailiq_api.factory import create_app
from retailiq_api.ml.workflow import DEMO_PLAN, DEMO_SLUG, seed_demo
from retailiq_api.value import registry
from retailiq_api.value.repository import examples
from retailiq_api.value.workflow import train_dataset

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


def test_demo_train(trained):
    assert trained.train_n == trained.validation.n == trained.test.n == 100
    assert trained.test.mae < trained.test.mean_baseline_mae
    assert trained.test.mae < trained.test.rate_baseline_mae


def test_metadata_predictions(http, trained):
    base = f"/api/v1/datasets/{DEMO_SLUG}/value"
    assert http.get(base + "/model").json() == {"model": None}
    mid = registry.publish(trained, activate=True)
    info = http.get(base + "/model")
    assert info.status_code == 200
    assert info.headers["cache-control"] == "no-store"
    assert info.json()["model"]["model_id"] == mid
    assert "parameters" not in info.json()["model"]
    params = {"as_of": "2025-12-01", "model_id": mid, "limit": 25}
    page = http.get(base + "/predictions", params=params)
    assert page.status_code == 200, page.text
    items = page.json()["items"]
    assert len(items) == 25
    assert all(0 <= i["expected_gross"] <= 1e15 and i["historical_rate"] >= 0 for i in items)
    assert len({i["customer_id"] for i in items}) == 25
    cursor = page.json()["next_cursor"]
    second = http.get(base + "/predictions", params=params | {"cursor": cursor})
    assert second.status_code == 200
    assert int(second.json()["items"][0]["customer_id"]) > int(items[-1]["customer_id"])
    assert (
        http.get(
            base + "/predictions", params=params | {"as_of": "2025-11-30", "cursor": cursor}
        ).status_code
        == 400
    )
    assert (
        http.get(base + "/predictions", params=params | {"model_id": "a" * 64}).status_code == 409
    )
    assert (
        http.get(base + "/predictions", params=params | {"as_of": "2025-09-30"}).status_code == 422
    )
    assert (
        http.get(base + "/predictions", params=params | {"as_of": "2025-12-02"}).status_code == 422
    )
    assert http.get(base + "/predictions", params=params | {"limit": 101}).status_code == 422
    assert (
        http.get(
            base + "/predictions", params=params | {"as_of": "2025-12-01T00:00:00"}
        ).status_code
        == 422
    )
    assert http.get("/api/v1/datasets/absent/value/model").status_code == 404
    (registry.ROOT / DEMO_SLUG / "active.json").write_text("corrupt")
    assert http.get(base + "/model").status_code == 503
    assert http.get(base + "/predictions", params=params).status_code == 503
    registry.publish(trained, activate=True)
    assert http.get(base + "/predictions", params=params).status_code == 200


def test_label_boundary_and_returns(engine):
    db = Database(engine)
    # Same historical features for four customers, different future outcome. Boundaries exact.
    rows = []
    for i in range(4):
        rows.append(
            changed(
                line_id=f"L{i}",
                order_id=f"O{i}",
                customer_id=f"C{i}",
                ordered_at="2025-02-28T12:00:00Z",
                kind="sale",
                quantity="1",
                unit_price="10",
            )
        )
    for i, stamp, kind in [
        (0, "2025-03-01T00:00:00Z", "sale"),
        (1, "2025-03-31T00:00:00Z", "sale"),
        (2, "2025-03-02T00:00:00Z", "return"),
    ]:
        rows.append(
            changed(
                line_id=f"F{i}",
                order_id=f"F{i}",
                customer_id=f"C{i}",
                ordered_at=stamp,
                kind=kind,
                quantity="1",
                unit_price="999",
            )
        )
    import_file(
        db,
        DatasetSpec("churn-boundary", "Boundary", "GBP", "UTC"),
        parse_csv(csv_bytes(*rows)),
        "boundary.csv",
    )
    with db.session() as session:
        dataset = session.scalar(select(Dataset).where(Dataset.slug == "churn-boundary"))
        observed = examples(session, dataset.id, date(2025, 3, 1), DEMO_PLAN)
    assert len(observed) == 4
    assert len({x for x, _, _ in observed}) == 1
    assert sorted(y for _, _, y in observed) == [0, 0, 0, 999]
    with pytest.raises(ValueError):
        train_dataset(db, "churn-boundary", DEMO_PLAN)


def test_cli_local_training(engine, monkeypatch, tmp_path, capsys):
    from retailiq_api.value import cli

    db = Database(engine)
    monkeypatch.setattr(cli.Database, "from_settings", lambda settings: db)
    monkeypatch.setattr(registry, "ROOT", tmp_path)
    assert cli.main(["demo"]) == 0
    assert '"activated": false' in capsys.readouterr().out
    assert registry.load(DEMO_SLUG) is None
    assert cli.main(["demo", "--activate"]) == 0
    assert '"activated": true' in capsys.readouterr().out
    assert registry.load(DEMO_SLUG)
    assert (
        cli.main(
            [
                "train",
                "--dataset",
                "missing",
                "--train",
                "2025-03-01",
                "--validation",
                "2025-06-01",
                "--test",
                "2025-09-01",
                "--observed-through",
                "2025-10-01",
                "--data-kind",
                "observed",
            ]
        )
        == 1
    )
    assert "TRAINING_UNAVAILABLE" in capsys.readouterr().out
