from datetime import date, datetime
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy.exc import OperationalError

from retailiq_api.config import Settings
from retailiq_api.data.customer_contracts import (
    CustomerFeaturePageQuery,
    CustomerFeatureQuery,
    RFMFeatures,
)
from retailiq_api.data.customer_service import CustomerFeatureService, feature
from retailiq_api.factory import create_app

WINDOW = {"start": "2025-01-01", "end": "2025-01-04"}
URL = "/api/v1/datasets/retail-demo/customer-features"


@pytest.mark.parametrize(
    "override",
    [
        {"start": "2025-02-30"},
        {"start": "2025-1-1"},
        {"start": datetime(2025, 1, 1)},
        {"start": 1735689600},
        {"start": "2025-01-04"},
        {"end": "2026-01-04"},
        {"end": "2101-01-02"},
        {"country": ""},
        {"country": " UK"},
        {"country": "UK\nUS"},
        {"limit": 0},
        {"limit": 101},
        {"limit": "bad"},
        {"cursor": ""},
        {"cursor": "x" * 513},
        {"sort": "monetary"},
        {"as_of": "2025-01-03"},
    ],
)
def test_invalid_feature_page_query(override):
    with pytest.raises(ValidationError):
        CustomerFeaturePageQuery(**(WINDOW | override))


def test_query_defaults_and_boundaries():
    page = CustomerFeaturePageQuery(start="2024-01-01", end="2025-01-01", limit=100)
    assert page.start == date(2024, 1, 1)
    assert page.cursor is None and page.limit == 100
    assert CustomerFeaturePageQuery(**WINDOW).limit == 25
    with pytest.raises(ValidationError):
        CustomerFeatureQuery(**WINDOW, limit=10)


@pytest.mark.parametrize("recency,frequency", [(0, 1), (367, 1), (1, 0)])
def test_rfm_contract_disallows_invalid_purchase_features(recency, frequency):
    with pytest.raises(ValidationError):
        RFMFeatures(recency_days=recency, frequency=frequency, monetary=Decimal("0"))


def test_exact_negative_money_and_recency_mapping():
    row = {
        "customer_id": 9007199254740993,
        "first_sale_date": date(2025, 1, 1),
        "last_sale_date": date(2025, 1, 3),
        "gross_sales": Decimal("0.0001"),
        "return_amount": Decimal("0.0002"),
        "net_revenue": Decimal("-0.0001"),
        "sale_orders": 2,
        "return_orders": 1,
        "transactions": 3,
        "line_items": 4,
        "units_sold": 3,
        "units_returned": 1,
        "net_units": 2,
    }
    result = feature(row, CustomerFeatureQuery(**WINDOW)).model_dump(mode="json")
    assert result["customer_id"] == "9007199254740993"
    assert result["rfm"] == {"recency_days": 1, "frequency": 2, "monetary": "-0.0001"}
    assert result["average_sale_order_value"] == "0.0001"
    assert result["metrics"]["units_sold"] == "3"


@pytest.mark.parametrize(
    "overrides",
    [
        {
            "app_env": "production",
            "frontend_url": "https://example.test",
            "database_url": "postgresql+psycopg://x:y@db.example/retailiq?sslmode=verify-full",
        },
        {
            "app_env": "staging",
            "frontend_url": "https://example.test",
            "database_url": "postgresql+psycopg://x:y@db.example/retailiq?sslmode=verify-full",
        },
        {"api_host": "0.0.0.0"},
    ],
)
def test_feature_endpoints_not_mounted_outside_local_dev(settings, overrides):
    cfg = Settings(_env_file=None, **(settings.model_dump() | overrides))
    with TestClient(create_app(cfg)) as http:
        assert http.get(URL, params=WINDOW).status_code == 404
        assert http.get(URL + "/1", params=WINDOW).status_code == 404
        assert http.get("/health/live").status_code == 200


def test_feature_endpoints_deny_nonlocal_peer(settings):
    cfg = Settings(_env_file=None, **(settings.model_dump() | {"app_env": "development"}))
    with TestClient(create_app(cfg), client=("203.0.113.1", 12345)) as http:
        assert http.get(URL, params=WINDOW).status_code == 403
        assert http.get(URL + "/1", params=WINDOW).status_code == 403


def test_feature_openapi_read_only_and_missing_database(client):
    paths = client.get("/openapi.json").json()["paths"]
    for path in (
        "/api/v1/datasets/{slug}/customer-features",
        "/api/v1/datasets/{slug}/customer-features/{customer_id}",
    ):
        assert "get" in paths[path]
        assert "post" not in paths[path]
    assert client.get(URL, params=WINDOW).status_code == 503
    assert client.get(URL + "/1", params=WINDOW).status_code == 503
    assert client.post(URL).status_code == 405


@pytest.mark.parametrize("suffix", ["", "/1"])
def test_feature_database_errors_remain_sanitized(client, monkeypatch, suffix):
    client.app.state.database = object()

    def broken(*args):
        raise OperationalError("private SQL", {"password": "private value"}, Exception("secret"))

    monkeypatch.setattr(CustomerFeatureService, "detail" if suffix else "page", broken)
    response = client.get(URL + suffix, params=WINDOW)
    assert response.status_code == 503
    assert response.headers["X-Request-ID"] == response.json()["error"]["request_id"]
    assert "private" not in response.text and "secret" not in response.text


@pytest.mark.parametrize(
    "suffix", ["/0", "/-1", "/9223372036854775808", "/not-an-id", "/01", "/1.0", "/+1", "/1e0"]
)
def test_feature_path_id_validated(client, suffix):
    client.app.state.database = object()
    assert client.get(URL + suffix, params=WINDOW).status_code == 422
