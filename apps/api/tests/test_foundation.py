import json
import logging
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from retailiq_api.config import Settings
from retailiq_api.factory import create_app
from retailiq_api.logging_config import JsonFormatter

ORIGIN = "http://localhost:5174"


def test_liveness(client):
    assert client.get("/health/live").json() == {"status": "alive"}


def test_readiness(client):
    assert client.get("/health/ready").json() == {
        "status": "ready",
        "checks": {"application": "ok"},
    }


def test_versioned_status(client):
    assert client.get("/api/v1/status").json() == {
        "service": "RetailIQ",
        "version": "0.1.0",
        "status": "ok",
    }


def test_docs_and_schema(client):
    assert client.get("/docs").status_code == 200
    assert "/api/v1/status" in client.get("/openapi.json").json()["paths"]


def test_request_id_unique_and_server_generated(client):
    first = client.get("/health/live", headers={"X-Request-ID": "untrusted"}).headers[
        "X-Request-ID"
    ]
    second = client.get("/health/live").headers["X-Request-ID"]
    assert UUID(first).version == 4 and UUID(second).version == 4
    assert first != second


def test_not_found(client):
    response = client.get("/unknown")
    assert response.status_code == 404
    assert response.json()["error"] == {
        "code": "HTTP_404",
        "message": "Not Found",
        "request_id": response.headers["X-Request-ID"],
    }


def test_method_not_allowed_preserves_header(client):
    response = client.post("/health/live")
    assert response.status_code == 405
    assert "GET" in response.headers["Allow"]
    assert response.json()["error"]["code"] == "HTTP_405"


def test_validation_does_not_echo_input(client):
    response = client.get("/_test/validate?count=sensitive-input")
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"
    assert "sensitive-input" not in response.text


def test_unexpected_error_is_safe_and_has_cors(client):
    response = client.get("/_test/fail", headers={"Origin": ORIGIN})
    assert response.status_code == 500
    assert response.json()["error"] == {
        "code": "INTERNAL_ERROR",
        "message": "Internal server error",
        "request_id": response.headers["X-Request-ID"],
    }
    assert "private diagnostic" not in response.text
    assert response.headers["Access-Control-Allow-Origin"] == ORIGIN


def test_allowed_origin(client):
    response = client.get("/health/live", headers={"Origin": ORIGIN})
    assert response.headers["Access-Control-Allow-Origin"] == ORIGIN
    assert "x-request-id" in response.headers["Access-Control-Expose-Headers"].lower()


def test_disallowed_origin(client):
    response = client.get("/health/live", headers={"Origin": "https://untrusted.example"})
    assert "Access-Control-Allow-Origin" not in response.headers
    assert response.status_code == 200  # CORS is a browser rule, not authorization.


def test_preflight(client):
    response = client.options(
        "/api/v1/status", headers={"Origin": ORIGIN, "Access-Control-Request-Method": "GET"}
    )
    assert response.status_code == 200
    assert response.headers["Access-Control-Allow-Origin"] == ORIGIN
    assert response.headers["X-Request-ID"]


def test_disallowed_preflight(client):
    response = client.options(
        "/api/v1/status",
        headers={"Origin": "https://untrusted.example", "Access-Control-Request-Method": "GET"},
    )
    assert response.status_code == 400
    assert "Access-Control-Allow-Origin" not in response.headers
    assert response.headers["X-Request-ID"]


@pytest.mark.parametrize(
    "overrides",
    [
        {"api_port": 0},
        {"app_env": "invalid"},
        {"api_prefix": "/wrong"},
        {"frontend_url": "http://localhost:5174/path"},
        {"app_env": "production", "app_debug": True, "frontend_url": "https://retail.example"},
        {"app_env": "production", "frontend_url": "http://retail.example"},
    ],
)
def test_invalid_settings(settings, overrides):
    with pytest.raises(ValidationError):
        Settings(_env_file=None, **(settings.model_dump() | overrides))


def test_production_disables_docs(settings):
    config = Settings(
        _env_file=None,
        **(
            settings.model_dump()
            | {
                "app_env": "production",
                "frontend_url": "https://retail.example",
                "database_url": "postgresql+psycopg://app:fake@db.example/retailiq?sslmode=verify-full",
            }
        ),
    )
    with TestClient(create_app(config)) as client:
        for path in ("/docs", "/redoc", "/openapi.json"):
            assert client.get(path).status_code == 404
        assert client.get("/health/live").status_code == 200


def test_app_instances_are_independent(settings):
    other = Settings(_env_file=None, **(settings.model_dump() | {"app_name": "Other"}))
    with TestClient(create_app(settings)) as a, TestClient(create_app(other)) as b:
        assert a.get("/api/v1/status").json()["service"] == "RetailIQ"
        assert b.get("/api/v1/status").json()["service"] == "Other"


def test_request_logs_do_not_include_query_string(client, caplog):
    with caplog.at_level(logging.INFO, logger="retailiq"):
        response = client.get("/health/live?secret=private-value")
    record = next(r for r in caplog.records if r.getMessage() == "http_request")
    data = json.loads(JsonFormatter().format(record))
    assert data["request_id"] == response.headers["X-Request-ID"]
    assert data["route"] == "/health/live"
    assert data["status_code"] == 200
    assert data["duration_ms"] >= 0
    assert "private-value" not in json.dumps(data)
