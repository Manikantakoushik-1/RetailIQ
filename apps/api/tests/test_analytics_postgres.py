"""Analytics reconciliation against real PostgreSQL in a guarded disposable schema."""

from decimal import Decimal, localcontext
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, func, insert, select, text
from test_ingestion_csv import changed, csv_bytes
from test_postgres_foundation import isolated_database, migration

from alembic import command
from retailiq_api.config import Settings
from retailiq_api.data import analytics_repository as repository
from retailiq_api.data.analytics_contracts import AnalyticsQuery, SeriesQuery
from retailiq_api.data.database import Database
from retailiq_api.data.ingestion import import_file
from retailiq_api.data.ingestion_csv import DatasetSpec, parse_csv, read_csv
from retailiq_api.data.models import Dataset, ImportBatch, Order, Product
from retailiq_api.data.read_service import ReadService
from retailiq_api.factory import create_app

pytestmark = pytest.mark.postgres
ROOT = Path(__file__).resolve().parents[3]
DEMO = "metrics-demo"
MIX = "metrics-mixed"
EMPTY = "metrics-empty"
LARGE = "metrics-large"
TIED = "metrics-tied"
WINDOW = {"start": "2025-01-01", "end": "2025-01-04"}

MIXED_ROWS = (
    changed(line_id="before", order_id="before", ordered_at="2024-12-31T23:59:59Z"),
    changed(line_id="L1", order_id="O1", ordered_at="2025-01-01T00:00:00Z", unit_price="0.1"),
    changed(
        line_id="L2",
        order_id="O1",
        ordered_at="2025-01-01T00:00:00Z",
        unit_price="0.2",
        quantity="1",
    ),
    changed(
        line_id="L3",
        order_id="O1",
        ordered_at="2025-01-01T00:00:00Z",
        unit_price="2.50",
        quantity="1",
        product_id="P2",
        product_name="Other",
    ),
    changed(
        line_id="L4",
        order_id="O2",
        ordered_at="2025-01-02T12:00:00Z",
        unit_price="0.1",
        quantity="1",
    ),
    changed(
        line_id="L5",
        order_id="O3",
        ordered_at="2025-01-02T12:00:00Z",
        unit_price="3",
        quantity="1",
        customer_id="C2",
        country="France",
        product_id="P2",
        product_name="Other",
    ),
    changed(
        line_id="L6",
        order_id="O4",
        ordered_at="2025-01-03T12:00:00Z",
        unit_price="0",
        quantity="5",
        customer_id="",
        country="",
        product_id="P3",
        product_name="",
        category="",
    ),
    changed(
        line_id="L7",
        order_id="R1",
        ordered_at="2025-01-03T12:00:00Z",
        unit_price="0.1",
        quantity="1",
        kind="return",
    ),
    changed(
        line_id="L8",
        order_id="R2",
        ordered_at="2025-01-03T12:00:00Z",
        unit_price="4",
        quantity="1",
        kind="return",
        customer_id="C3",
        country="France",
        product_id="P2",
        product_name="Other",
    ),
    changed(
        line_id="after",
        order_id="after",
        ordered_at="2025-01-04T00:00:00Z",
        unit_price="99",
        quantity="1",
        customer_id="C3",
        country="France",
        product_id="P2",
        product_name="Other",
    ),
)


@pytest.fixture(scope="module")
def analytics_engine(test_url):
    with isolated_database(test_url) as engine:
        migration(engine, command.upgrade, "head")
        db = Database(engine)
        import_file(
            db,
            DatasetSpec(DEMO, "Sample", "GBP", "Europe/London"),
            read_csv(ROOT / "data/samples/retail-transactions.csv"),
            "sample.csv",
        )
        import_file(
            db,
            DatasetSpec(MIX, "Mixed", "USD", "America/New_York"),
            parse_csv(csv_bytes(*MIXED_ROWS)),
            "mixed.csv",
        )
        huge = [
            changed(
                line_id=f"huge-{i}",
                order_id="huge",
                unit_price="99999999999999.9999",
                quantity="2147483647",
            )
            for i in range(30)
        ]
        import_file(
            db,
            DatasetSpec(LARGE, "Large Numeric", "EUR", "UTC"),
            parse_csv(
                csv_bytes(
                    *huge,
                    changed(
                        line_id="huge-return",
                        order_id="R",
                        kind="return",
                        unit_price="99999999999999.9999",
                        quantity="2147483647",
                    ),
                )
            ),
            "large.csv",
        )
        import_file(
            db,
            DatasetSpec(TIED, "Tie ranks", "GBP", "UTC"),
            parse_csv(
                csv_bytes(
                    changed(
                        line_id="tie-1",
                        order_id="tie-1",
                        country="B",
                        product_id="P2",
                        product_name="Other",
                    ),
                    changed(line_id="tie-2", order_id="tie-2", country="A", product_id="P1"),
                    changed(
                        line_id="tie-3",
                        order_id="tie-3",
                        country="",
                        product_id="P3",
                        product_name="Third",
                    ),
                )
            ),
            "tied.csv",
        )
        # Empty legacy order is not a transaction in analytics (no accepted lines).
        with engine.begin() as conn:
            dataset_id = conn.execute(
                insert(Dataset)
                .values(slug=EMPTY, name="Empty", currency="EUR", source_timezone="UTC")
                .returning(Dataset.id)
            ).scalar_one()
            conn.execute(
                insert(Order).values(
                    dataset_id=dataset_id,
                    external_id="line-less",
                    ordered_at="2025-01-02T00:00:00Z",
                    kind="sale",
                )
            )
        yield engine


@pytest.fixture
def http(analytics_engine, monkeypatch):
    monkeypatch.setattr(Database, "from_settings", lambda _: Database(analytics_engine))
    config = Settings(
        _env_file=None,
        app_env="test",
        database_url="postgresql+psycopg://test:placeholder@localhost/retailiq_test",
    )
    with TestClient(create_app(config)) as client:
        yield client


def url(resource, slug=DEMO):
    return f"/api/v1/datasets/{slug}/analytics/{resource}"


def get(http, resource, slug=DEMO, **overrides):
    response = http.get(url(resource, slug), params=WINDOW | overrides)
    assert response.status_code == 200, response.text
    assert response.headers["Cache-Control"] == "no-store"
    assert response.headers["X-Request-ID"]
    return response.json()


def test_sample_kpi_accuracy_and_read_scope(http):
    result = get(http, "summary")
    assert result["dataset_slug"] == DEMO
    assert result["currency"] == "GBP" and result["timezone"] == "UTC"
    assert result["metrics"] == {
        "gross_sales": "39.0000",
        "return_amount": "10.2500",
        "net_revenue": "28.7500",
        "sale_orders": 2,
        "return_orders": 1,
        "transactions": 3,
        "line_items": 4,
        "units_sold": "6",
        "units_returned": "1",
        "net_units": "5",
    }
    assert result["average_sale_order_value"] == "19.5000"
    # Reconcile with Module 2.3's independent order-level endpoint.
    orders = http.get(f"/api/v1/datasets/{DEMO}/transactions").json()["items"]
    assert sum(Decimal(item["net_amount"]) for item in orders) == Decimal(
        result["metrics"]["net_revenue"]
    )


def test_exact_boundaries_no_double_count_and_distinct_currency(http):
    result = get(http, "summary", MIX)
    assert result["currency"] == "USD"
    assert result["metrics"] == {
        "gross_sales": "6.0000",
        "return_amount": "4.1000",
        "net_revenue": "1.9000",
        "sale_orders": 4,
        "return_orders": 2,
        "transactions": 6,
        "line_items": 8,
        "units_sold": "11",
        "units_returned": "2",
        "net_units": "9",
    }
    assert result["average_sale_order_value"] == "1.5000"
    assert get(http, "summary", MIX, end="2025-01-02")["metrics"]["transactions"] == 1
    assert get(http, "summary", MIX, country="France")["metrics"]["net_revenue"] == "-1.0000"
    assert get(http, "summary", MIX, country="' OR 1=1 --")["metrics"]["transactions"] == 0


def test_precision_over_decimal_default_context(http):
    result = get(http, "summary", LARGE)
    with localcontext() as ctx:
        ctx.prec = 80
        amount = Decimal("99999999999999.9999") * 2147483647
        expected = amount * 30
        net = amount * 29
    assert len(expected.as_tuple().digits) > 28
    assert Decimal(result["metrics"]["gross_sales"]) == expected
    assert Decimal(result["metrics"]["net_revenue"]) == net
    assert Decimal(result["average_sale_order_value"]) == expected
    assert result["metrics"]["units_sold"] == str(30 * 2147483647)


def test_return_only_and_no_data_semantics(http):
    returns = get(http, "summary", start="2025-01-03", end="2025-01-04")
    assert returns["metrics"]["sale_orders"] == 0
    assert returns["metrics"]["net_revenue"] == "-10.2500"
    assert returns["average_sale_order_value"] is None
    empty = get(http, "summary", EMPTY)
    assert empty["metrics"]["net_revenue"] == "0.0000"
    assert empty["metrics"]["transactions"] == 0 and empty["average_sale_order_value"] is None
    for resource in ("products", "countries"):
        result = get(http, resource, EMPTY)
        assert result["items"] == [] and not result["truncated"]


@pytest.mark.parametrize(
    ("granularity", "labels"),
    [
        ("day", ["2024-12-31", "2025-01-01", "2025-01-02", "2025-01-03", "2025-01-04"]),
        ("week", ["2024-12-30"]),
        ("month", ["2024-12-01", "2025-01-01"]),
    ],
)
def test_series_zero_fill_reconciliation_and_calendar_labels(http, granularity, labels):
    result = get(http, "series", start="2024-12-31", end="2025-01-05", granularity=granularity)
    points = result["points"]
    assert [p["bucket_start"] for p in points] == labels
    assert sum(Decimal(p["metrics"]["net_revenue"]) for p in points) == Decimal("28.7500")
    assert sum(p["metrics"]["transactions"] for p in points) == 3
    if granularity in ("day", "month"):
        assert points[0]["metrics"]["net_revenue"] == "0.0000"
    if granularity == "day":
        assert points[-1]["metrics"]["transactions"] == 0


def test_utc_bucketing_independent_of_session_time_zone(analytics_engine):
    reader = ReadService(Database(analytics_engine))
    with reader.snapshot() as session:
        session.execute(text("SET LOCAL TIME ZONE 'Pacific/Auckland'"))
        dataset_id = session.scalar(select(Dataset.id).where(Dataset.slug == MIX))
        rows = repository.series(session, dataset_id, SeriesQuery(**WINDOW))
        assert [(str(row["bucket_start"]), row["transactions"]) for row in rows] == [
            ("2025-01-01", 1),
            ("2025-01-02", 2),
            ("2025-01-03", 3),
        ]


def test_country_breakdown_null_negative_and_limit(http):
    result = get(http, "countries", MIX)
    assert [row["country"] for row in result["items"]] == ["UK", None, "France"]
    assert [Decimal(row["metrics"]["net_revenue"]) for row in result["items"]] == [
        Decimal("2.9000"),
        Decimal(0),
        Decimal("-1.0000"),
    ]
    assert not result["truncated"]
    assert sum(row["metrics"]["transactions"] for row in result["items"]) == 6
    limited = get(http, "countries", MIX, limit=1)
    assert len(limited["items"]) == 1 and limited["truncated"]
    filtered = get(http, "countries", MIX, country="France")
    assert [row["country"] for row in filtered["items"]] == ["France"]


def test_product_breakdown_line_dedup_and_truncation(http):
    result = get(http, "products", MIX)
    rows = result["items"]
    assert [row["product_id"] for row in rows] == ["P2", "P1", "P3"]
    assert [Decimal(row["metrics"]["net_revenue"]) for row in rows] == [
        Decimal("1.5000"),
        Decimal("0.4000"),
        Decimal(0),
    ]
    assert rows[1]["metrics"]["sale_orders"] == 2  # two P1 lines in O1 count once
    assert rows[-1]["name"] is None and rows[-1]["category"] is None
    assert sum(row["metrics"]["transactions"] for row in rows) == 7  # cross-product nonadditivity
    assert sum(row["metrics"]["line_items"] for row in rows) == 8
    assert get(http, "products", MIX, limit=2)["truncated"]
    assert len(get(http, "products", MIX, country="France")["items"]) == 1


def test_customer_metrics_anonymous_returns_and_repeat_scope(http):
    result = get(http, "customers", MIX)
    assert result["identified_sale_customers"] == 2
    assert result["repeat_sale_customers"] == 1
    assert result["sale_orders_with_customer"] == 3
    assert result["anonymous_sale_orders"] == 1
    assert result["repeat_customer_rate"] == "0.5000"
    assert "customer_id" not in result
    assert get(http, "customers", MIX, country="UK")["repeat_customer_rate"] == "1.0000"
    assert get(http, "customers", EMPTY)["repeat_customer_rate"] is None
    assert get(http, "customers", start="2025-01-03")["identified_sale_customers"] == 0


@pytest.mark.parametrize(
    "params",
    [
        {},
        {"start": "2025-01-01"},
        {"end": "2025-01-04"},
        WINDOW | {"end": "2025-01-01"},
        WINDOW | {"end": "2026-02-01"},
        WINDOW | {"start": "2025-01-01T00:00:00Z"},
        WINDOW | {"kind": "sale"},
    ],
)
def test_invalid_http_window(http, params):
    response = http.get(url("summary"), params=params)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


@pytest.mark.parametrize(
    ("resource", "params"),
    [
        ("series", {"granularity": "hour"}),
        ("countries", {"limit": 101}),
        ("products", {"limit": 0}),
    ],
)
def test_resource_specific_bad_query(http, resource, params):
    assert http.get(url(resource), params=WINDOW | params).status_code == 422


@pytest.mark.parametrize("resource", ["summary", "series", "countries", "products", "customers"])
def test_missing_dataset_and_constant_query_count(http, analytics_engine, resource):
    assert http.get(url(resource, "absent"), params=WINDOW).status_code == 404
    calls = []

    def record(conn, cursor, statement, parameters, context, executemany):
        if statement.lstrip().upper().startswith("SELECT"):
            calls.append(statement)

    event.listen(analytics_engine, "before_cursor_execute", record)
    try:
        get(http, resource, MIX)
        assert len(calls) == 2  # dataset lookup plus one aggregate query
    finally:
        event.remove(analytics_engine, "before_cursor_execute", record)


def test_real_analytics_plan_and_12000_line_aggregate(test_url):
    # The fixture and ANALYZE run only in the guarded, isolated test database.
    with isolated_database(test_url) as engine:
        migration(engine, command.upgrade, "head")
        with engine.begin() as conn:
            did = conn.execute(
                insert(Dataset)
                .values(slug="analytics-plan", name="Plan", currency="GBP", source_timezone="UTC")
                .returning(Dataset.id)
            ).scalar_one()
            pid = conn.execute(
                insert(Product)
                .values(dataset_id=did, external_id="P", name="Plan")
                .returning(Product.id)
            ).scalar_one()
            bid = conn.execute(
                insert(ImportBatch)
                .values(
                    dataset_id=did,
                    source_filename="fixture.csv",
                    content_sha256="f" * 64,
                    status="succeeded",
                    row_count=12000,
                    accepted_rows=12000,
                    rejected_rows=0,
                    duplicate_rows=0,
                    completed_at=func.now(),
                )
                .returning(ImportBatch.id)
            ).scalar_one()
            conn.execute(
                text("""
                INSERT INTO orders (dataset_id, external_id, ordered_at, kind, country)
                SELECT :did, 'plan-' || g, TIMESTAMPTZ '2025-01-01 00:00:00+00' + g * INTERVAL '1 second',
                    CASE WHEN g % 5 = 0 THEN 'return' ELSE 'sale' END,
                    CASE WHEN g % 100 = 0 THEN 'Rare' ELSE 'Common' END
                FROM generate_series(1, 12000) AS g
            """),
                {"did": did},
            )
            conn.execute(
                text("""
                INSERT INTO order_items (dataset_id, order_id, product_id, import_batch_id, source_row_number, quantity, unit_price)
                SELECT :did, id, :pid, :bid, row_number() OVER (ORDER BY id), 2, 1.2500
                FROM orders WHERE dataset_id = :did
            """),
                {"did": did, "pid": pid, "bid": bid},
            )
            conn.execute(text("ANALYZE orders"))
            conn.execute(text("ANALYZE order_items"))
            for query, expected, count in (
                (AnalyticsQuery(**WINDOW), Decimal("18000.0000"), 12000),
                (AnalyticsQuery(**WINDOW, country="Rare"), Decimal("-300.0000"), 120),
            ):
                statement = repository.summary_statement(did, query)
                row = conn.execute(statement).mappings().one()
                assert row["net_revenue"] == expected and row["transactions"] == count
                sql = str(
                    statement.compile(
                        dialect=engine.dialect, compile_kwargs={"literal_binds": True}
                    )
                )
                plan = conn.exec_driver_sql(
                    "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql
                ).scalar()[0]
                assert plan["Plan"]["Actual Rows"] == 1
                print(
                    "aggregate:",
                    query.country,
                    "input_orders:",
                    count,
                    "execution_ms:",
                    plan["Execution Time"],
                )


def test_maximum_window_zero_filled(http):
    response = get(http, "series", EMPTY, start="2024-01-01", end="2025-01-01")
    assert len(response["points"]) == 366
    assert response["points"][0]["bucket_start"] == "2024-01-01"
    assert response["points"][-1]["bucket_start"] == "2024-12-31"
    assert all(p["metrics"]["net_revenue"] == "0.0000" for p in response["points"])


def test_tied_breakdown_ranks_are_deterministic(http, analytics_engine):
    country = get(http, "countries", TIED)
    assert [row["country"] for row in country["items"]] == ["A", "B", None]
    assert get(http, "countries", TIED, limit=2)["items"] == country["items"][:2]
    with analytics_engine.connect() as conn:
        product_ids = conn.scalars(
            select(Product.external_id)
            .join(Dataset, Dataset.id == Product.dataset_id)
            .where(Dataset.slug == TIED)
            .order_by(Product.id)
        ).all()
    result = get(http, "products", TIED, limit=2)
    assert result["truncated"]
    assert [row["product_id"] for row in result["items"]] == product_ids[:2]
    assert get(http, "products", TIED, limit=2) == result
