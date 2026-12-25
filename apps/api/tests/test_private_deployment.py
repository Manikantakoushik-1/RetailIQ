import base64

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from retailiq_api.config import Settings
from retailiq_api.private_deployment import (
    Admission,
    PrivateGateway,
    create_private_app,
)

PASSWORD = "a" * 64
AUTH = ("viewer", PASSWORD)


@pytest.fixture
def gateway():
    app = FastAPI()

    @app.get("/api/v1/status")
    def status():
        return {"status": "ok"}

    @app.get("/health/live")
    def live():
        return {"status": "alive"}

    @app.get("/assets/bundle-123.js")
    def static():
        return "bundle"

    return PrivateGateway(app, PASSWORD, Admission(1, 20, 2))


@pytest.mark.parametrize(
    "path",
    ["/", "/api/v1/status", "/metrics", "/health/ready", "/assets/bundle-123.js"],
)
def test_auth_required(gateway, path):
    with TestClient(gateway, base_url="http://127.0.0.1:8080") as client:
        response = client.get(path)
        assert response.status_code == 401
        assert response.headers["www-authenticate"].startswith("Basic")
        assert response.headers["cache-control"] == "no-store"
        assert response.json()["error"]["request_id"] == response.headers["x-request-id"]


@pytest.mark.parametrize(
    "header",
    [
        "Bearer token",
        "Basic !",
        "Basic " + "x" * 260,
        "Basic " + base64.b64encode(b"viewer:wrong").decode(),
    ],
)
def test_invalid_auth(gateway, header):
    with TestClient(gateway, base_url="http://127.0.0.1:8080") as client:
        assert client.get("/api/v1/status", headers={"Authorization": header}).status_code == 401


def test_live_is_minimal(gateway):
    with TestClient(gateway, base_url="http://127.0.0.1:8080") as client:
        assert client.get("/health/live").json() == {"status": "alive"}


def test_authenticated_and_headers(gateway):
    with TestClient(gateway, base_url="http://127.0.0.1:8080") as client:
        response = client.get("/api/v1/status", auth=AUTH)
        assert response.json() == {"status": "ok"}
        assert response.headers["cache-control"] == "no-store"
        assert response.headers["x-frame-options"] == "DENY"
        assert response.headers["x-content-type-options"] == "nosniff"
        assert gateway.admission.active == 0
        assert (
            "immutable" in client.get("/assets/bundle-123.js", auth=AUTH).headers["cache-control"]
        )


@pytest.mark.parametrize("method", ["POST", "PATCH", "PUT", "DELETE", "OPTIONS"])
def test_read_only(gateway, method):
    with TestClient(gateway, base_url="http://127.0.0.1:8080") as client:
        assert client.request(method, "/api/v1/status", auth=AUTH).status_code == 405


def test_rate_limit(gateway):
    gateway.admission.tokens = 0
    with TestClient(gateway, base_url="http://127.0.0.1:8080") as client:
        response = client.get("/api/v1/status", auth=AUTH)
        assert response.status_code == 429
        assert response.headers["retry-after"] == "1"


def test_capacity(gateway):
    gateway.admission.active = 2
    with TestClient(gateway, base_url="http://127.0.0.1:8080") as client:
        response = client.get("/api/v1/status", auth=AUTH)
        assert response.status_code == 503
        assert gateway.admission.active == 2


def test_target_bound(gateway):
    with TestClient(gateway, base_url="http://127.0.0.1:8080") as client:
        assert client.get("/api/v1/status?q=" + "x" * 2050, auth=AUTH).status_code == 414


def test_metrics(gateway):
    with TestClient(gateway, base_url="http://127.0.0.1:8080") as client:
        client.get("/api/v1/status", auth=AUTH)
        client.get("/api/v1/status")
        response = client.get("/metrics", auth=AUTH)
        assert response.status_code == 200
        assert 'status_class="2xx"} 1' in response.text
        assert 'status_class="4xx"} 1' in response.text
        assert "retailiq_gateway_duration_seconds_count 2" in response.text
        assert PASSWORD not in response.text
        assert "/api/v1/status" not in response.text


def test_invalid_startup(gateway):
    with pytest.raises(ValueError):
        PrivateGateway(gateway.app, "default", Admission(1, 1, 1))
    with pytest.raises(ValueError):
        Admission(0, 1, 1)


def valid_settings(**kwargs):
    return Settings(
        _env_file=None,
        database_url="postgresql+psycopg://user:password@localhost:1/db",
        **kwargs,
    )


def test_private_router(tmp_path):
    (tmp_path / "index.html").write_text("RetailIQ page")
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets" / "app-123.js").write_text("script")
    app = create_private_app(valid_settings(), PASSWORD, tmp_path, Admission(100, 100, 8))
    with TestClient(
        app, client=("198.51.100.10", 1234), base_url="http://127.0.0.1:8080"
    ) as client:
        assert client.get("/customers", auth=AUTH).text == "RetailIQ page"
        assert client.get("/assets/app-123.js", auth=AUTH).text == "script"
        assert client.get("/assets/missing.js", auth=AUTH).status_code == 404
        assert client.get("/docs", auth=AUTH).status_code == 404
        assert client.get("/openapi.json", auth=AUTH).status_code == 404
        assert client.get("/api/v1/not-real", auth=AUTH).status_code == 404
        assert client.get("/api/v1/datasets").status_code == 401
        # Authenticated remote peer reaches the real repository (database is unavailable).
        assert client.get("/api/v1/datasets", auth=AUTH).status_code == 503


def test_wrong_profile(tmp_path):
    with pytest.raises(ValueError):
        create_private_app(
            valid_settings(api_host="0.0.0.0"), PASSWORD, tmp_path, Admission(1, 1, 1)
        )
    with pytest.raises(ValueError):
        create_private_app(Settings(_env_file=None), PASSWORD, tmp_path, Admission(1, 1, 1))
    with pytest.raises(ValueError):
        create_private_app(valid_settings(), PASSWORD, tmp_path, Admission(1, 1, 1))


def test_reject_unexpected_host(gateway):
    with TestClient(gateway, base_url="http://not-the-local-origin.example") as client:
        assert client.get("/api/v1/status", auth=AUTH).status_code == 400


def test_header_cannot_bypass_default_peer_guard():
    from retailiq_api.factory import create_app

    with TestClient(create_app(valid_settings()), client=("198.51.100.10", 1234)) as client:
        response = client.get(
            "/api/v1/datasets",
            headers={"retailiq.private_authenticated": "true", "X-Forwarded-For": "127.0.0.1"},
            auth=AUTH,
        )
        assert response.status_code == 403
