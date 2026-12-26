"""Database acceptance tests use the existing isolated test schema guard."""

# ruff: noqa: F401, F811
import pytest
from sqlalchemy import select, update
from test_postgres_foundation import engine
from test_release_pipeline import RETURN, SALE, prep

from retailiq_api.data.database import Database
from retailiq_api.data.models import Dataset, OrderItem
from retailiq_api.release import prepare as preparation
from retailiq_api.release.evidence import load_bundle, publish_evidence, reconcile

pytestmark = pytest.mark.postgres


def test_real_db_reconciliation_replay_and_drift(engine, tmp_path, monkeypatch):
    monkeypatch.setattr(preparation, "MAX_BATCH_ROWS", 1)
    path, manifest = prep(tmp_path, SALE, SALE, RETURN)
    database = Database(engine)
    first = load_bundle(database, path)
    assert (first["inserted_rows"], first["batches"]) == (3, 3)
    second = load_bundle(database, path)
    assert (second["inserted_rows"], second["replayed_batches"]) == (0, 3)
    report = reconcile(database, path)
    assert report["metrics"] == manifest["metrics"]
    assert all(item["status"] == "unavailable" for item in report["models"].values())
    publish_evidence(report, tmp_path / "evidence")
    with engine.begin() as conn:
        dataset_id = conn.scalar(select(Dataset.id).where(Dataset.slug == manifest["dataset_slug"]))
        conn.execute(update(OrderItem).where(OrderItem.dataset_id == dataset_id).values(quantity=3))
    with pytest.raises(ValueError, match="Database aggregates"):
        reconcile(database, path)


def test_reject_incomplete_import(engine, tmp_path):
    from retailiq_api.data.ingestion import import_file
    from retailiq_api.data.ingestion_csv import DatasetSpec, read_csv

    path, manifest = prep(tmp_path, SALE)
    db = Database(engine)
    spec = DatasetSpec(manifest["dataset_slug"], manifest["dataset_name"], "GBP", "Europe/London")
    # Register an empty dataset via direct fixture deliberately, then require complete batch import.
    with engine.begin() as connection:
        connection.execute(
            Dataset.__table__.insert().values(
                slug=spec.slug,
                name=spec.name,
                currency=spec.currency,
                source_timezone=spec.source_timezone,
            )
        )
    with pytest.raises(ValueError, match="Incomplete"):
        reconcile(db, path)
    entry = manifest["batches"][0]
    import_file(db, spec, read_csv(path / entry["file"]), entry["file"])
    assert reconcile(db, path)["status"] == "reconciled"
