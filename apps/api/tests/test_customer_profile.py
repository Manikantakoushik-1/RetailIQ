"""Profile behavior reconciles with the scored detail in one PostgreSQL snapshot."""
# ruff: noqa: F811

from decimal import Decimal, localcontext

import pytest
from sqlalchemy import event
from test_customer_postgres import DEMO, MIX, OTHER, PRECISION, WINDOW, id_for
from test_customer_postgres import http as http
from test_customer_postgres import rfm_engine as rfm_engine
from test_segment_postgres import VARIED, WIDE  # noqa: F401
from test_segment_postgres import varied as varied

pytestmark = pytest.mark.postgres


def url(slug, key, suffix="/profile"):
    return f"/api/v1/datasets/{slug}/customer-segments/{key}{suffix}"


def get(client, slug, key, params):
    response = client.get(url(slug, key), params=params)
    assert response.status_code == 200, response.text
    assert response.headers["Cache-Control"] == "no-store"
    assert response.headers["X-Request-ID"]
    return response.json()


def first(client, slug, window=WINDOW):
    response = client.get(f"/api/v1/datasets/{slug}/customer-segments", params=window)
    assert response.status_code == 200
    return response.json()["items"][0]["customer_id"]


def reconcile(profile):
    with localcontext() as ctx:
        ctx.prec = 100
        for name, expected in profile["customer"]["metrics"].items():
            actual = sum(Decimal(str(point["metrics"][name])) for point in profile["activity"])
            assert actual == Decimal(str(expected)), name


def test_sample_profile(http):
    key = first(http, DEMO)
    profile = get(http, DEMO, key, WINDOW)
    assert profile["customer"] == http.get(url(DEMO, key, ""), params=WINDOW).json()["customer"]
    assert [row["bucket_start"] for row in profile["activity"]] == [
        "2025-01-01",
        "2025-01-02",
        "2025-01-03",
    ]
    assert [Decimal(row["metrics"]["net_revenue"]) for row in profile["activity"]] == [
        Decimal("25.5"),
        Decimal("0"),
        Decimal("-10.25"),
    ]
    assert profile["customer"]["scores"]["code"] == "333"
    assert not profile["products_truncated"]
    assert len(profile["products"]) == 2
    assert sum(Decimal(row["metrics"]["net_revenue"]) for row in profile["products"]) == Decimal(
        "15.25"
    )
    reconcile(profile)


@pytest.mark.parametrize("country", [None, "UK", "France"])
def test_country_scope_and_negative_amount(http, rfm_engine, country):
    params = WINDOW | ({"country": country} if country else {})
    key = id_for(rfm_engine, MIX, "source-alice")
    result = get(http, MIX, key, params)
    reconcile(result)
    assert result["country"] == country
    assert (
        Decimal(result["customer"]["rfm"]["monetary"])
        == {None: Decimal("-1.1"), "UK": Decimal("-4.1"), "France": Decimal("3")}[country]
    )
    assert sum(Decimal(p["metrics"]["net_revenue"]) for p in result["products"]) == Decimal(
        result["customer"]["rfm"]["monetary"]
    )


def test_precision_and_maximum_date_window(http):
    key = first(http, PRECISION)
    profile = get(http, PRECISION, key, {"start": "2024-01-05", "end": "2025-01-05"})
    assert len(profile["activity"]) == 366
    reconcile(profile)


def test_profile_excludes_later_event_and_other_customers(http, varied):
    key = first(http, VARIED, WIDE)
    initial = get(http, VARIED, key, WIDE)
    reconcile(initial)
    assert all(p["bucket_start"] < WIDE["end"] for p in initial["activity"])
    assert initial["customer"] == http.get(url(VARIED, key, ""), params=WIDE).json()["customer"]


@pytest.mark.parametrize("external", ["source-inactive", "source-return-only", "source-empty"])
def test_ineligible_profile(http, rfm_engine, external):
    assert http.get(url(MIX, id_for(rfm_engine, MIX, external)), params=WINDOW).status_code == 404


def test_profile_isolation_and_validation(http, rfm_engine):
    other = id_for(rfm_engine, OTHER, "source-alice")
    assert http.get(url(MIX, other), params=WINDOW).status_code == 404
    assert http.get(url("not-found", other), params=WINDOW).status_code == 404
    assert http.get(url(OTHER, other), params=WINDOW | {"limit": 1}).status_code == 422
    assert http.get(url(OTHER, "9223372036854775808"), params=WINDOW).status_code == 422


def test_four_selects_only(http, rfm_engine):
    customer_id = first(http, DEMO)
    statements = []

    def capture(conn, cursor, statement, parameters, context, executemany):
        if statement.lstrip().upper().startswith(("SELECT", "WITH")):
            statements.append(statement)

    event.listen(rfm_engine, "before_cursor_execute", capture)
    try:
        get(http, DEMO, customer_id, WINDOW)
    finally:
        event.remove(rfm_engine, "before_cursor_execute", capture)
    assert len(statements) == 4


def test_top_products_truncated_and_ordered(http, rfm_engine):
    from test_ingestion_csv import changed, csv_bytes

    from retailiq_api.data.database import Database
    from retailiq_api.data.ingestion import import_file
    from retailiq_api.data.ingestion_csv import DatasetSpec, parse_csv

    slug = "profile-many-products"
    rows = [
        changed(
            line_id=f"line-{i}",
            order_id="single-order",
            customer_id="one-customer",
            product_id=f"product-{i}",
            quantity="1",
            unit_price=str(i),
        )
        for i in range(1, 13)
    ]
    import_file(
        Database(rfm_engine),
        DatasetSpec(slug, slug, "GBP", "UTC"),
        parse_csv(csv_bytes(*rows)),
        "sample.csv",
    )
    key = first(http, slug)
    profile = get(http, slug, key, WINDOW)
    assert profile["products_truncated"]
    assert len(profile["products"]) == 10
    assert [Decimal(p["metrics"]["net_revenue"]) for p in profile["products"]] == list(
        map(Decimal, range(12, 2, -1))
    )
    assert profile["customer"]["rfm"]["frequency"] == 1
    assert profile["customer"]["scores"]["code"] == "333"
    reconcile(profile)
