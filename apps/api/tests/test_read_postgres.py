"""Real PostgreSQL integration, isolated using the Module 2.1 test guard."""

from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, insert, inspect, select, text
from sqlalchemy.exc import DBAPIError
from test_ingestion_csv import BASE, changed, csv_bytes
from test_postgres_foundation import isolated_database, migration

from alembic import command
from retailiq_api.config import Settings
from retailiq_api.data.database import Database
from retailiq_api.data.ingestion import import_file
from retailiq_api.data.ingestion_csv import DatasetSpec, parse_csv, read_csv
from retailiq_api.data.models import Dataset, Order
from retailiq_api.data.read_contracts import OrderQuery
from retailiq_api.data.read_cursor import Position
from retailiq_api.data.read_repository import order_page_statement
from retailiq_api.data.read_service import ReadService
from retailiq_api.factory import create_app

pytestmark = pytest.mark.postgres
ROOT = Path(__file__).resolve().parents[3]
DEMO = "read-demo"
TIED = "read-tied"
EMPTY = "read-empty"


@pytest.fixture(scope="module")
def read_engine(test_url):
    with isolated_database(test_url) as engine:
        migration(engine, command.upgrade, "head")
        db = Database(engine)
        spec = DatasetSpec(DEMO, "Read Demo", "GBP", "Europe/London")
        sample = read_csv(ROOT / "data/samples/retail-transactions.csv")
        import_file(db, spec, sample, "private-source.csv")
        # Different byte digest, identical normalized lines (all duplicates).
        sample_bytes = (ROOT / "data/samples/retail-transactions.csv").read_bytes()
        bom = b"\xef\xbb\xbf"
        alternate = parse_csv(
            sample_bytes.removeprefix(bom) if sample_bytes.startswith(bom) else bom + sample_bytes
        )
        assert import_file(db, spec, alternate, "private-renamed.csv").accepted_rows == 0
        tied = DatasetSpec(TIED, "Tie Demo", "USD", "UTC")
        import_file(
            db,
            tied,
            parse_csv(
                csv_bytes(
                    BASE,
                    changed(line_id="L2", order_id="O2"),
                    changed(line_id="L3", order_id="O3"),
                    changed(line_id="L4", order_id="O4"),
                )
            ),
            "tied.csv",
        )
        with engine.begin() as connection:
            connection.execute(
                insert(Dataset).values(
                    slug=EMPTY, name="Empty", currency="EUR", source_timezone="UTC"
                )
            )
        yield engine


@pytest.fixture
def http(read_engine, monkeypatch):
    monkeypatch.setattr(Database, "from_settings", lambda _: Database(read_engine))
    settings = Settings(
        _env_file=None,
        app_env="test",
        database_url="postgresql+psycopg://test:placeholder@localhost/retailiq_test",
    )
    with TestClient(create_app(settings)) as client:
        yield client


def url(slug=DEMO, resource="transactions"):
    return f"/api/v1/datasets/{slug}/{resource}"


def data(client, endpoint, params=None):
    response = client.get(endpoint, params=params)
    assert response.status_code == 200, response.text
    assert response.headers["Cache-Control"] == "no-store"
    assert response.headers["X-Request-ID"]
    return response.json()


def walk(client, endpoint, **filters):
    seen = []
    cursor = None
    for _ in range(20):  # Fail bounded if a page accidentally loops.
        params = {"limit": 1, **filters}
        if cursor is not None:
            params["cursor"] = cursor
        page = data(client, endpoint, params)
        seen.extend(page["items"])
        cursor = page["next_cursor"]
        if cursor is None:
            return seen
    pytest.fail("Pagination failed to terminate")


def test_dataset_pages_and_detail(http):
    rows = walk(http, "/api/v1/datasets")
    assert {row["slug"] for row in rows} == {DEMO, TIED, EMPTY}
    assert len(rows) == 3 and all(isinstance(row["id"], str) for row in rows)
    detail = data(http, f"/api/v1/datasets/{DEMO}")
    assert detail["currency"] == "GBP" and detail["source_timezone"] == "Europe/London"
    assert detail["created_at"].endswith("Z")
    assert http.get("/api/v1/datasets/absent").status_code == 404
    assert http.get("/api/v1/datasets/INVALID").status_code == 422


def test_transaction_amounts_and_anonymity(http):
    page = data(http, url())
    assert page["next_cursor"] is None
    rows = {row["order_id"]: row for row in page["items"]}
    assert set(rows) == {"O001", "O002", "R001"}
    assert rows["O001"]["item_count"] == 2
    assert rows["O001"]["total_quantity"] == "3"
    assert rows["O001"]["gross_amount"] == "25.5000"
    assert rows["R001"]["net_amount"] == "-10.2500"
    assert rows["O002"]["anonymous"] and not rows["O001"]["anonymous"]
    assert sum(Decimal(row["net_amount"]) for row in rows.values()) == Decimal("28.7500")
    assert all(
        row["currency"] == "GBP" and row["ordered_at"].endswith("Z") for row in rows.values()
    )
    assert all("customer_id" not in row and "source_row_sha256" not in row for row in rows.values())


@pytest.mark.parametrize("sort", ["newest", "oldest"])
def test_tied_timestamp_pagination(http, sort):
    rows = walk(http, url(TIED), sort=sort)
    ids = [int(row["id"]) for row in rows]
    assert len(set(ids)) == len(ids) == 4
    assert ids == sorted(ids, reverse=sort == "newest")
    assert all(row["currency"] == "USD" for row in rows)


def test_filters_and_half_open_dates(http):
    result = data(
        http,
        url(),
        {
            "sort": "oldest",
            "kind": "sale",
            "country": "United Kingdom",
            "start": "2025-01-01T12:00:00Z",
            "end": "2025-01-02T10:30:00Z",
        },
    )
    assert [row["order_id"] for row in result["items"]] == ["O001"]
    assert [row["order_id"] for row in data(http, url(), {"kind": "return"})["items"]] == ["R001"]
    assert data(http, url(), {"country": "' OR 1=1 --"})["items"] == []
    assert data(http, url(EMPTY)) == {"items": [], "next_cursor": None}
    assert http.get(url("absent")).status_code == 404


@pytest.mark.parametrize(
    "params",
    [
        {"limit": 0},
        {"limit": 101},
        {"offset": 1},
        {"sort": "bad"},
        {"kind": "bad"},
        {"start": "2025-01-01"},
        {"start": "2025-01-01T00:00:00"},
        {"start": "2025-01-02T00:00:00Z", "end": "2025-01-01T00:00:00Z"},
    ],
)
def test_query_errors(http, params):
    response = http.get(url(), params=params)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


def test_invalid_cursor_scope_filter_and_sort(http):
    cursor = data(http, url(), {"limit": 1})["next_cursor"]
    assert cursor
    for endpoint, params in [
        (url(TIED), {"cursor": cursor}),
        (url(), {"cursor": cursor, "sort": "oldest"}),
        (url(), {"cursor": cursor, "kind": "sale"}),
        (url(resource="import-batches"), {"cursor": cursor}),
        (url(), {"cursor": "invalid"}),
    ]:
        response = http.get(endpoint, params=params)
        assert response.status_code == 400
        assert response.json()["error"]["code"] == "HTTP_400"
    # Changing page size is allowed. Canonical UTC filters allow equivalent offsets.
    assert len(data(http, url(), {"cursor": cursor, "limit": 100})["items"]) == 2
    page = data(http, url(), {"limit": 1, "start": "2025-01-01T12:00:00Z"})
    other = data(http, url(), {"cursor": page["next_cursor"], "start": "2025-01-01T17:30:00+05:30"})
    assert len(other["items"]) == 2


def test_import_batch_pagination_is_scoped_and_private(http):
    rows = walk(http, url(resource="import-batches"))
    assert len(rows) == 2
    assert sorted(row["accepted_rows"] for row in rows) == [0, 4]
    for row in rows:
        assert row["status"] == "succeeded"
        assert (
            row["row_count"] == row["accepted_rows"] + row["duplicate_rows"] + row["rejected_rows"]
        )
        assert "source_filename" not in row and "content_sha256" not in row
    assert len(data(http, url(TIED, "import-batches"))["items"]) == 1
    assert data(http, url(EMPTY, "import-batches")) == {"items": [], "next_cursor": None}
    assert http.get(url("absent", "import-batches")).status_code == 404


def test_read_only_transaction_and_bounded_select_count(read_engine, http):
    reader = ReadService(Database(read_engine))
    with pytest.raises(DBAPIError), reader.snapshot() as session:
        assert session.scalar(text("SHOW transaction_read_only")) == "on"
        assert session.scalar(text("SHOW transaction_isolation")) == "repeatable read"
        session.execute(
            insert(Dataset).values(
                slug="forbidden", name="Forbidden", currency="GBP", source_timezone="UTC"
            )
        )
    statements = []

    def observe(conn, cursor, statement, parameters, context, executemany):
        if statement.lstrip().upper().startswith("SELECT"):
            statements.append(statement)

    event.listen(read_engine, "before_cursor_execute", observe)
    try:
        result = data(http, url(TIED), {"limit": 100})
        assert len(result["items"]) == 4
        assert len(statements) == 3  # dataset, order keys + rows, one aggregate
    finally:
        event.remove(read_engine, "before_cursor_execute", observe)


def test_migration_and_country_index(test_url):
    with isolated_database(test_url) as engine:
        migration(engine, command.upgrade, "0002_ingestion_identity")
        with engine.begin() as connection:
            connection.execute(
                insert(Dataset).values(
                    slug="preserved", name="Preserved", currency="GBP", source_timezone="UTC"
                )
            )
        assert Database(engine).readiness() == "schema_not_ready"
        migration(engine, command.upgrade, "head")
        assert Database(engine).readiness() == "ok"
        migration(engine, command.check)
        indexes = {i["name"]: i for i in inspect(engine).get_indexes("orders")}
        assert indexes["ix_orders_dataset_country_date_id"]["column_names"] == [
            "dataset_id",
            "country",
            "ordered_at",
            "id",
        ]
        with engine.connect() as connection:
            assert connection.scalar(select(Dataset.slug)) == "preserved"
        migration(engine, command.downgrade, "0002_ingestion_identity")
        assert "ix_orders_dataset_country_date_id" not in {
            i["name"] for i in inspect(engine).get_indexes("orders")
        }


def test_real_query_plan_and_keyset_bounds(test_url):
    with isolated_database(test_url) as read_engine:
        migration(read_engine, command.upgrade, "head")
        # Entirely synthetic orders, in the disposable test schema. No production EXPLAIN ANALYZE.
        with read_engine.begin() as connection:
            dataset_id = connection.execute(
                insert(Dataset)
                .values(
                    slug="plan-fixture", name="Plan fixture", currency="GBP", source_timezone="UTC"
                )
                .returning(Dataset.id)
            ).scalar_one()
            connection.execute(
                text("""
                INSERT INTO orders (dataset_id, external_id, ordered_at, kind, country)
                SELECT :dataset_id, 'plan-' || g, TIMESTAMPTZ '2025-01-01 00:00:00+00'
                    + g * INTERVAL '1 second', 'sale',
                    CASE WHEN g % 100 = 0 THEN 'Rare' ELSE 'Common' END
                FROM generate_series(1, 12000) AS g
            """),
                {"dataset_id": dataset_id},
            )
            connection.execute(text("ANALYZE orders"))
            latest = connection.execute(
                select(Order.id, Order.ordered_at)
                .where(Order.dataset_id == dataset_id)
                .order_by(Order.ordered_at.desc(), Order.id.desc())
                .limit(1)
            ).one()
            after = Position(latest.id, latest.ordered_at)
            for query in (OrderQuery(limit=10), OrderQuery(limit=10, country="Rare")):
                statement = order_page_statement(dataset_id, query, after)
                # Literal binds ONLY for controlled fixture plan diagnostics, never for API input.
                sql = str(
                    statement.compile(
                        dialect=read_engine.dialect, compile_kwargs={"literal_binds": True}
                    )
                )
                assert "OFFSET" not in sql.upper()
                assert "LIMIT 11" in sql.upper()
                plan = connection.exec_driver_sql(
                    "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql
                ).scalar()[0]
                assert plan["Plan"]["Actual Rows"] == 11

                def indexes(node):
                    names = [node["Index Name"]] if "Index Name" in node else []
                    for child in node.get("Plans", []):
                        names.extend(indexes(child))
                    return names

                print(
                    "order seek:",
                    query.country,
                    "indexes:",
                    indexes(plan["Plan"]),
                    "execution_ms:",
                    plan["Execution Time"],
                )
                # Planner choices are hardware/statistics-specific; don’t enforce elapsed time or a
                # particular plan shape. The index existence and bounded return are tested separately.
