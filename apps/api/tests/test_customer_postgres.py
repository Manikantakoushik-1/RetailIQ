"""Real PostgreSQL customer RFM semantics, isolation and bounded-query regressions."""

from decimal import Decimal, localcontext
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, insert, select, text
from test_ingestion_csv import changed, csv_bytes
from test_postgres_foundation import isolated_database, migration

from alembic import command
from retailiq_api.config import Settings
from retailiq_api.data import customer_repository as repository
from retailiq_api.data.customer_contracts import CustomerFeaturePageQuery, CustomerFeatureQuery
from retailiq_api.data.customer_service import CustomerFeatureService
from retailiq_api.data.database import Database
from retailiq_api.data.ingestion import import_file
from retailiq_api.data.ingestion_csv import DatasetSpec, parse_csv, read_csv
from retailiq_api.data.models import Customer, Dataset, Order
from retailiq_api.data.read_service import ReadService
from retailiq_api.factory import create_app

pytestmark = pytest.mark.postgres
ROOT = Path(__file__).resolve().parents[3]
WINDOW = {"start": "2025-01-01", "end": "2025-01-04"}
DEMO = "rfm-demo"
MIX = "rfm-mixed"
OTHER = "rfm-other"
SCALE = "rfm-scale"
PRECISION = "rfm-precision"
SNAPSHOT = "rfm-snapshot"

MIXED_ROWS = (
    changed(
        line_id="before",
        order_id="before",
        customer_id="source-alice",
        ordered_at="2024-12-31T23:59:59Z",
        quantity="1",
        unit_price="50",
    ),
    changed(
        line_id="A1",
        order_id="A",
        customer_id="source-alice",
        ordered_at="2025-01-01T00:00:00Z",
        quantity="2",
        unit_price="0.1",
    ),
    changed(
        line_id="A2",
        order_id="A",
        customer_id="source-alice",
        ordered_at="2025-01-01T00:00:00Z",
        quantity="1",
        unit_price="0.2",
    ),
    changed(
        line_id="B1",
        order_id="B",
        customer_id="source-alice",
        ordered_at="2025-01-02T23:30:00-02:00",
        quantity="1",
        unit_price="3",
        country="France",
    ),
    changed(
        line_id="R1",
        order_id="R",
        customer_id="source-alice",
        ordered_at="2025-01-03T23:45:00Z",
        kind="return",
        quantity="1",
        unit_price="4.50",
    ),
    changed(
        line_id="after",
        order_id="after",
        customer_id="source-alice",
        ordered_at="2025-01-04T00:00:00Z",
        quantity="1",
        unit_price="99",
    ),
    changed(
        line_id="free",
        order_id="free",
        customer_id="source-free",
        ordered_at="2025-01-02T12:00:00Z",
        quantity="1",
        unit_price="0",
    ),
    changed(
        line_id="return-only",
        order_id="return-only",
        customer_id="source-return-only",
        kind="return",
        quantity="1",
        unit_price="3",
    ),
    changed(
        line_id="future",
        order_id="future",
        customer_id="source-return-only",
        ordered_at="2025-01-04T00:00:00Z",
    ),
    changed(
        line_id="old",
        order_id="old",
        customer_id="source-inactive",
        ordered_at="2024-12-31T23:59:59Z",
    ),
    changed(
        line_id="inactive-return",
        order_id="inactive-return",
        customer_id="source-inactive",
        ordered_at="2025-01-02T12:00:00Z",
        kind="return",
    ),
    changed(
        line_id="anonymous", order_id="anonymous", customer_id="", quantity="1", unit_price="5"
    ),
)


@pytest.fixture(scope="module")
def rfm_engine(test_url):
    with isolated_database(test_url) as engine:
        migration(engine, command.upgrade, "head")
        db = Database(engine)

        def seed(slug, rows):
            import_file(
                db, DatasetSpec(slug, slug, "GBP", "UTC"), parse_csv(csv_bytes(*rows)), "sample.csv"
            )

        import_file(
            db,
            DatasetSpec(DEMO, "Sample", "GBP", "Europe/London"),
            read_csv(ROOT / "data/samples/retail-transactions.csv"),
            "sample.csv",
        )
        seed(MIX, MIXED_ROWS)
        seed(OTHER, [changed(customer_id="source-alice", quantity="1", unit_price="88")])
        seed(SNAPSHOT, [changed(customer_id="source-snapshot", quantity="1", unit_price="5")])
        seed(
            SCALE,
            [
                changed(
                    line_id=f"line-{i}",
                    order_id=f"order-{i}",
                    customer_id=f"customer-{i:04d}",
                    quantity="1",
                    unit_price="1",
                )
                for i in range(123)
            ],
        )
        seed(
            PRECISION,
            [
                changed(
                    line_id=f"huge-{i}",
                    order_id="huge",
                    quantity="2147483647",
                    unit_price="99999999999999.9999",
                )
                for i in range(30)
            ],
        )
        with engine.begin() as conn:
            dataset = conn.scalar(select(Dataset.id).where(Dataset.slug == MIX))
            empty_customer = conn.scalar(
                insert(Customer)
                .values(dataset_id=dataset, external_id="source-empty")
                .returning(Customer.id)
            )
            conn.execute(
                insert(Order).values(
                    dataset_id=dataset,
                    customer_id=empty_customer,
                    external_id="no-items",
                    ordered_at="2025-01-02T00:00:00Z",
                    kind="sale",
                    country="UK",
                )
            )
            conn.execute(
                insert(Dataset).values(
                    slug="rfm-empty", name="Empty", currency="GBP", source_timezone="UTC"
                )
            )
        yield engine


@pytest.fixture
def http(rfm_engine, monkeypatch):
    monkeypatch.setattr(Database, "from_settings", lambda _: Database(rfm_engine))
    settings = Settings(
        _env_file=None,
        app_env="test",
        database_url="postgresql+psycopg://test:placeholder@localhost/retailiq_test",
    )
    with TestClient(create_app(settings)) as client:
        yield client


def url(slug=DEMO, suffix=""):
    return f"/api/v1/datasets/{slug}/customer-features{suffix}"


def get(http, slug=DEMO, suffix="", **overrides):
    response = http.get(url(slug, suffix), params=WINDOW | overrides)
    assert response.status_code == 200, response.text
    assert response.headers["Cache-Control"] == "no-store"
    assert response.headers["X-Request-ID"]
    return response.json()


def id_for(engine, slug, external):
    with engine.connect() as conn:
        return str(
            conn.scalar(
                select(Customer.id)
                .join(Dataset, Dataset.id == Customer.dataset_id)
                .where(Dataset.slug == slug, Customer.external_id == external)
            )
        )


def test_sample_exact_rfm_excludes_anonymous_revenue(http):
    page = get(http)
    assert page["feature_version"] == "rfm-v1"
    assert page["dataset_slug"] == DEMO and page["currency"] == "GBP" and page["timezone"] == "UTC"
    assert page["start"] == WINDOW["start"] and page["end"] == WINDOW["end"]
    assert page["next_cursor"] is None and len(page["items"]) == 1
    row = page["items"][0]
    assert row["rfm"] == {"recency_days": 3, "frequency": 1, "monetary": "15.2500"}
    assert row["first_sale_date"] == row["last_sale_date"] == "2025-01-01"
    assert row["metrics"] == {
        "gross_sales": "25.5000",
        "return_amount": "10.2500",
        "net_revenue": "15.2500",
        "sale_orders": 1,
        "return_orders": 1,
        "transactions": 2,
        "line_items": 3,
        "units_sold": "3",
        "units_returned": "1",
        "net_units": "2",
    }
    assert row["average_sale_order_value"] == "25.5000"
    assert "C001" not in str(page)
    aggregate = http.get(f"/api/v1/datasets/{DEMO}/analytics/customers", params=WINDOW).json()
    assert aggregate["identified_sale_customers"] == len(page["items"])
    assert aggregate["sale_orders_with_customer"] == sum(
        r["rfm"]["frequency"] for r in page["items"]
    )
    detail = get(http, suffix="/" + row["customer_id"])
    assert detail["customer"] == row


def test_event_time_recency_returns_negative_net_and_free_purchase(http, rfm_engine):
    page = get(http, MIX)
    rows = {r["customer_id"]: r for r in page["items"]}
    alice = rows[id_for(rfm_engine, MIX, "source-alice")]
    free = rows[id_for(rfm_engine, MIX, "source-free")]
    assert len(rows) == 2
    assert alice["rfm"] == {"recency_days": 1, "frequency": 2, "monetary": "-1.1000"}
    assert alice["first_sale_date"] == "2025-01-01"
    assert alice["last_sale_date"] == "2025-01-03"
    assert alice["metrics"]["gross_sales"] == "3.4000"
    assert alice["metrics"]["return_amount"] == "4.5000"
    assert alice["average_sale_order_value"] == "1.7000"
    assert free["rfm"] == {"recency_days": 2, "frequency": 1, "monetary": "0.0000"}
    assert free["average_sale_order_value"] == "0.0000"
    assert "source-alice" not in str(page)


@pytest.mark.parametrize("external", ["source-return-only", "source-inactive", "source-empty"])
def test_return_only_inactive_and_line_less_customers_not_eligible(http, rfm_engine, external):
    customer = id_for(rfm_engine, MIX, external)
    assert http.get(url(MIX, "/" + customer), params=WINDOW).status_code == 404
    assert customer not in {row["customer_id"] for row in get(http, MIX)["items"]}


def test_country_filter_is_transaction_scope(http, rfm_engine):
    page = get(http, MIX, country="UK")
    row = next(
        r for r in page["items"] if r["customer_id"] == id_for(rfm_engine, MIX, "source-alice")
    )
    assert row["rfm"] == {"recency_days": 3, "frequency": 1, "monetary": "-4.1000"}
    assert row["last_sale_date"] == "2025-01-01"  # Later return does not reset recency.
    france = get(http, MIX, country="France")["items"]
    assert len(france) == 1
    assert france[0]["rfm"] == {"recency_days": 1, "frequency": 1, "monetary": "3.0000"}
    assert get(http, MIX, country="Nowhere")["items"] == []


def test_cutoff_excludes_first_event_at_end_and_changes_when_window_moves(http, rfm_engine):
    alice = id_for(rfm_engine, MIX, "source-alice")
    row = get(http, MIX, suffix="/" + alice, start="2025-01-04", end="2025-01-05")["customer"]
    assert row["rfm"] == {"recency_days": 1, "frequency": 1, "monetary": "99.0000"}
    assert row["last_sale_date"] == "2025-01-04"


def test_dataset_isolation_and_empty_missing_dataset(http, rfm_engine):
    alice = id_for(rfm_engine, MIX, "source-alice")
    other = id_for(rfm_engine, OTHER, "source-alice")
    assert alice != other
    assert http.get(url(OTHER, "/" + alice), params=WINDOW).status_code == 404
    assert http.get(url(MIX, "/" + other), params=WINDOW).status_code == 404
    assert get(http, OTHER)["items"][0]["rfm"]["monetary"] == "88.0000"
    assert get(http, "rfm-empty")["items"] == []
    assert get(http, "rfm-empty")["next_cursor"] is None
    assert http.get(url("not-found"), params=WINDOW).status_code == 404
    assert http.get(url("not-found", "/1"), params=WINDOW).status_code == 404
    assert http.get(url(MIX, "/9223372036854775807"), params=WINDOW).status_code == 404


def test_money_and_units_precision_beyond_javascript_safe_integer(http):
    row = get(http, PRECISION)["items"][0]
    with localcontext() as ctx:
        ctx.prec = 60
        expected = Decimal("99999999999999.9999") * 2147483647 * 30
    assert Decimal(row["rfm"]["monetary"]) == expected
    assert row["metrics"]["units_sold"] == str(2147483647 * 30)
    assert row["rfm"]["frequency"] == 1


def test_keyset_pagination_no_duplicates_and_limit_change(http):
    first = get(http, SCALE, limit=100)
    assert len(first["items"]) == 100 and first["next_cursor"]
    second = get(http, SCALE, limit=23, cursor=first["next_cursor"])
    assert len(second["items"]) == 23 and second["next_cursor"] is None
    ids = [int(item["customer_id"]) for item in first["items"] + second["items"]]
    assert ids == sorted(set(ids)) and len(ids) == 123
    assert sum(item["rfm"]["frequency"] for item in first["items"] + second["items"]) == 123


@pytest.mark.parametrize(
    "override",
    [
        {"start": "2025-01-02"},
        {"end": "2025-01-05"},
        {"country": "UK"},
    ],
)
def test_cursor_bound_to_feature_window_and_country(http, override):
    first = get(http, SCALE, limit=1)
    response = http.get(url(SCALE), params=WINDOW | {"cursor": first["next_cursor"]} | override)
    assert response.status_code == 400


def test_cursor_rejects_other_dataset_other_resource_and_garbage(http):
    token = get(http, SCALE, limit=1)["next_cursor"]
    assert http.get(url(MIX), params=WINDOW | {"cursor": token}).status_code == 400
    transaction = http.get(f"/api/v1/datasets/{SCALE}/transactions", params={"limit": 1}).json()[
        "next_cursor"
    ]
    assert http.get(url(SCALE), params=WINDOW | {"cursor": transaction}).status_code == 400
    assert http.get(url(SCALE), params=WINDOW | {"cursor": "invalid"}).status_code == 400


@pytest.mark.parametrize(
    "params",
    [
        {},
        {"start": WINDOW["start"]},
        WINDOW | {"limit": 101},
        WINDOW | {"end": "2025-01-01"},
        WINDOW | {"sort": "value"},
        WINDOW | {"country": " UK"},
    ],
)
def test_api_query_validation(http, params):
    assert http.get(url(), params=params).status_code == 422


def test_detail_rejects_pagination_parameters(http):
    customer = get(http)["items"][0]["customer_id"]
    assert http.get(url(suffix="/" + customer), params=WINDOW | {"limit": 1}).status_code == 422


def test_constant_select_count_and_visible_page_aggregation(http, rfm_engine, monkeypatch):
    queries = []
    aggregated = []
    original = repository.features

    def record(_conn, _cursor, statement, _parameters, _context, _many):
        if statement.lstrip().upper().startswith("SELECT"):
            queries.append(statement)

    def capture(session, dataset_id, query, ids):
        aggregated.append(list(ids))
        return original(session, dataset_id, query, ids)

    monkeypatch.setattr(repository, "features", capture)
    event.listen(rfm_engine, "before_cursor_execute", record)
    try:
        page = get(http, SCALE, limit=25)
        assert len(queries) == 3
        assert len(page["items"]) == len(aggregated[0]) == 25
        assert "OFFSET" not in queries[1].upper()
        queries.clear()
        get(http, SCALE, suffix="/" + page["items"][0]["customer_id"])
        assert len(queries) == 2 and len(aggregated[1]) == 1
        queries.clear()
        get(http, "rfm-empty")
        assert len(queries) == 2 and aggregated[2] == []
    finally:
        event.remove(rfm_engine, "before_cursor_execute", record)


def test_snapshot_is_consistent_during_concurrent_import(http, rfm_engine, monkeypatch):
    original = repository.eligible_customers
    imported = False

    def import_after_selection(session, dataset_id, query, after):
        nonlocal imported
        ids = original(session, dataset_id, query, after)
        if not imported:
            imported = True
            import_file(
                Database(rfm_engine),
                DatasetSpec(SNAPSHOT, SNAPSHOT, "GBP", "UTC"),
                parse_csv(
                    csv_bytes(
                        changed(
                            line_id="later",
                            order_id="later",
                            customer_id="source-snapshot",
                            ordered_at="2025-01-03T12:00:00Z",
                            quantity="1",
                            unit_price="10",
                        )
                    )
                ),
                "later.csv",
            )
        return ids

    monkeypatch.setattr(repository, "eligible_customers", import_after_selection)
    initial = get(http, SNAPSHOT)["items"][0]
    assert initial["rfm"]["frequency"] == 1 and initial["rfm"]["monetary"] == "5.0000"
    refreshed = get(http, SNAPSHOT)["items"][0]
    assert refreshed["rfm"]["frequency"] == 2 and refreshed["rfm"]["monetary"] == "15.0000"


def test_utc_day_independent_of_database_session_timezone(rfm_engine):
    # Exercise explicitly non-UTC session without mutating service configuration.
    with rfm_engine.connect() as connection, connection.begin():
        connection.execute(text("SET LOCAL TIME ZONE 'Pacific/Honolulu'"))
        dataset = connection.scalar(select(Dataset.id).where(Dataset.slug == MIX))
        alice = int(id_for(rfm_engine, MIX, "source-alice"))
        rows = (
            connection.execute(
                repository.feature_statement(dataset, CustomerFeatureQuery(**WINDOW), [alice])
            )
            .mappings()
            .all()
        )
        assert rows[0]["last_sale_date"].isoformat() == "2025-01-03"


def test_service_page_is_read_only_and_reconciles_with_customer_analytics(rfm_engine):
    reader = ReadService(Database(rfm_engine))
    features = CustomerFeatureService(reader).page(MIX, CustomerFeaturePageQuery(**WINDOW))
    from retailiq_api.data.analytics_service import AnalyticsService

    result = AnalyticsService(reader).customers(MIX, CustomerFeatureQuery(**WINDOW))
    assert len(features.items) == result.identified_sale_customers
    assert sum(item.rfm.frequency for item in features.items) == result.sale_orders_with_customer
    assert sum(item.rfm.frequency > 1 for item in features.items) == result.repeat_sale_customers
