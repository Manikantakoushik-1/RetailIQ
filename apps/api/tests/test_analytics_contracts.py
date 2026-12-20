from datetime import date, datetime
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy.exc import OperationalError

from retailiq_api.config import Settings
from retailiq_api.data.analytics_contracts import AnalyticsQuery, BreakdownQuery, SeriesQuery
from retailiq_api.data.analytics_service import AnalyticsService, buckets, metrics, quotient
from retailiq_api.factory import create_app

WINDOW = {"start": "2025-01-01", "end": "2025-01-04"}
URL = "/api/v1/datasets/retail-demo/analytics"


@pytest.mark.parametrize(
    "overrides",
    [
        {"start": "2025-02-30"},
        {"start": "2025-1-01"},
        {"start": "2025-01-01T00:00:00Z"},
        {"start": datetime(2025, 1, 1)},
        {"start": 1735689600},
        {"start": "2025-01-04"},
        {"start": "2025-01-05"},
        {"start": "1899-12-31"},
        {"end": "2101-01-02"},
        {"end": "2026-01-03"},
        {"country": ""},
        {"country": " "},
        {"country": " UK"},
        {"country": "UK\nUS"},
        {"country": "x" * 101},
        {"kind": "sale"},
        {"limit": 10},
    ],
)
def test_bad_analytics_query(overrides):
    with pytest.raises(ValidationError):
        AnalyticsQuery(**(WINDOW | overrides))


@pytest.mark.parametrize("limit", [0, 101, "bad"])
def test_breakdown_limits(limit):
    with pytest.raises(ValidationError):
        BreakdownQuery(**WINDOW, limit=limit)


def test_typed_contract_bounds():
    assert AnalyticsQuery(start=date(2024, 1, 1), end=date(2025, 1, 1)).start == date(2024, 1, 1)
    assert BreakdownQuery(**WINDOW).limit == 10
    assert BreakdownQuery(**WINDOW, limit=100).limit == 100
    assert SeriesQuery(**WINDOW).granularity == "day"
    with pytest.raises(ValidationError):
        SeriesQuery(**WINDOW, granularity="hour")


def test_calendar_buckets_leap_day_and_edges():
    assert list(buckets(date(2024, 2, 28), date(2024, 3, 2), "day")) == [
        date(2024, 2, 28),
        date(2024, 2, 29),
        date(2024, 3, 1),
    ]
    assert list(buckets(date(2025, 1, 1), date(2025, 1, 7), "week")) == [
        date(2024, 12, 30),
        date(2025, 1, 6),
    ]
    assert list(buckets(date(2024, 12, 31), date(2025, 2, 1), "month")) == [
        date(2024, 12, 1),
        date(2025, 1, 1),
    ]
    assert len(list(buckets(date(2024, 1, 1), date(2025, 1, 1), "day"))) == 366


def test_exact_decimal_average_and_zeroes():
    assert quotient(Decimal("39.0000"), 2) == Decimal("19.5000")
    assert quotient(1, 3) == Decimal("0.3333")
    assert quotient(Decimal("0.0001"), 2) == Decimal("0.0001")
    large = Decimal("999999999999999999999999999999999999.9999")
    assert quotient(large, 1) == large
    assert quotient(0, 0) is None
    zero = metrics()
    assert zero.model_dump(mode="json") == {
        "gross_sales": "0.0000",
        "return_amount": "0.0000",
        "net_revenue": "0.0000",
        "sale_orders": 0,
        "return_orders": 0,
        "transactions": 0,
        "line_items": 0,
        "units_sold": "0",
        "units_returned": "0",
        "net_units": "0",
    }


@pytest.mark.parametrize(
    "overrides",
    [
        {
            "app_env": "staging",
            "frontend_url": "https://example.test",
            "database_url": "postgresql+psycopg://app:fake@db.example/retailiq?sslmode=verify-full",
        },
        {
            "app_env": "production",
            "frontend_url": "https://example.test",
            "database_url": "postgresql+psycopg://app:fake@db.example/retailiq?sslmode=verify-full",
        },
        {"api_host": "0.0.0.0"},
    ],
)
def test_disabled_config(settings, overrides):
    cfg = Settings(_env_file=None, **(settings.model_dump() | overrides))
    with TestClient(create_app(cfg)) as http:
        assert http.get(URL + "/summary", params=WINDOW).status_code == 404
        assert http.get("/health/live").status_code == 200


def test_no_store_access_boundary_and_openapi(client, monkeypatch):
    paths = client.get("/openapi.json").json()["paths"]
    for resource in ("summary", "series", "countries", "products", "customers"):
        route = "/api/v1/datasets/{slug}/analytics/" + resource
        assert "get" in paths[route] and "post" not in paths[route]
        assert client.get(URL + "/" + resource, params=WINDOW).status_code == 503
    assert client.post(URL + "/summary").status_code == 405

    client.app.state.database = object()

    def broken(self, slug, query):
        raise OperationalError("private SQL", {"password": "private value"}, Exception("secret"))

    monkeypatch.setattr(AnalyticsService, "summary", broken)
    response = client.get(URL + "/summary", params=WINDOW)
    assert response.status_code == 503
    assert response.headers["X-Request-ID"]
    assert "private" not in response.text and "secret" not in response.text


def test_nonlocal_peer_denied(settings):
    cfg = Settings(_env_file=None, **(settings.model_dump() | {"app_env": "development"}))
    with TestClient(create_app(cfg), client=("203.0.113.1", 12345)) as http:
        assert http.get(URL + "/summary", params=WINDOW).status_code == 403
