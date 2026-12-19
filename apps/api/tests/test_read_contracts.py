import base64
import json
from datetime import UTC, datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy.exc import OperationalError

from retailiq_api.config import Settings
from retailiq_api.data.read_contracts import OrderQuery, PageQuery
from retailiq_api.data.read_cursor import (
    InvalidCursor,
    Position,
    decode_cursor,
    encode_cursor,
    scope_digest,
)
from retailiq_api.data.read_service import ReadService
from retailiq_api.factory import create_app

SCOPE = scope_digest("transactions", "demo", {"sort": "newest"})


def raw_token(payload):
    return base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip("=")


def test_cursor_round_trip_and_scope_binding():
    stamp = datetime(2025, 1, 1, 5, 30, tzinfo=timezone(timedelta(hours=5, minutes=30)))
    position = Position(9223372036854775807, stamp)
    token = encode_cursor(SCOPE, position)
    assert decode_cursor(token, SCOPE, timed=True) == Position(
        position.id, datetime(2025, 1, 1, tzinfo=UTC)
    )
    assert decode_cursor(encode_cursor(SCOPE, Position(1)), SCOPE) == Position(1)
    assert decode_cursor(None, SCOPE) is None
    with pytest.raises(InvalidCursor):
        decode_cursor(token, scope_digest("transactions", "other"), timed=True)
    with pytest.raises(InvalidCursor):
        decode_cursor(token, SCOPE)


@pytest.mark.parametrize(
    "token",
    [
        "",
        "a" * 513,
        "invalid+",
        "YQ",
        raw_token([]),
        raw_token({"v": 99, "s": SCOPE, "id": 1, "at": None}),
        raw_token({"v": True, "s": SCOPE, "id": 1, "at": None}),
        raw_token({"v": 1, "s": SCOPE, "id": True, "at": None}),
        raw_token({"v": 1, "s": SCOPE, "id": 0, "at": None}),
        raw_token({"v": 1, "s": SCOPE, "id": 2**63, "at": None}),
        raw_token({"v": 1, "s": SCOPE, "id": 1, "at": "2025-01-01T00:00:00"}),
        raw_token({"v": 1, "s": SCOPE, "id": 1, "at": 1}),
        raw_token({"v": 1, "s": SCOPE, "id": 1, "at": None, "extra": 1}),
        raw_token({"v": 1, "s": SCOPE, "id": 1, "at": "0001-01-01T00:00:00+01:00"}),
    ],
)
def test_reject_malformed_cursor(token):
    with pytest.raises(InvalidCursor):
        decode_cursor(token, SCOPE, timed=True)


def test_noncanonical_token_and_missing_time():
    with pytest.raises(InvalidCursor):
        decode_cursor(raw_token({"v": 1, "s": SCOPE, "id": 1, "at": None}), SCOPE)
    with pytest.raises(InvalidCursor):
        decode_cursor(encode_cursor(SCOPE, Position(1)), SCOPE, timed=True)
    with pytest.raises(InvalidCursor):
        decode_cursor(
            raw_token({"v": 1, "s": SCOPE, "id": 1, "at": "2025-01-01T00:00:00"}), SCOPE, timed=True
        )


@pytest.mark.parametrize(
    "values",
    [
        {"limit": 0},
        {"limit": 101},
        {"limit": "x"},
        {"offset": 10},
        {"cursor": ""},
        {"sort": "arbitrary"},
        {"kind": "refund"},
        {"country": " "},
        {"country": "UK\nX"},
        {"country": "a" * 101},
        {"start": "2025-01-01"},
        {"start": "notTtime"},
        {"start": "2025-01-01T00:00:00"},
        {"start": "0001-01-01T00:00:00+01:00"},
        {"start": "2025-01-02T00:00:00Z", "end": "2025-01-01T00:00:00Z"},
        {"start": "2025-01-01T00:00:00Z", "end": "2025-01-01T00:00:00Z"},
    ],
)
def test_invalid_query(values):
    with pytest.raises(ValidationError):
        OrderQuery(**values)


def test_query_normalization():
    q = OrderQuery(start="2025-01-01T05:30:00+05:30", end="2025-01-02T00:00:00Z")
    assert q.start == datetime(2025, 1, 1, tzinfo=UTC)
    assert q.limit == PageQuery().limit == 25
    assert OrderQuery(start=datetime(2025, 1, 1, tzinfo=UTC)).start == q.start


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
def test_public_and_deployed_configuration_disable_data_api(settings, overrides):
    cfg = Settings(_env_file=None, **(settings.model_dump() | overrides))
    with TestClient(create_app(cfg)) as http:
        assert http.get("/api/v1/datasets").status_code == 404
        assert http.get("/health/live").status_code == 200


def test_missing_database_and_error_sanitization(client, monkeypatch):
    response = client.get("/api/v1/datasets")
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "HTTP_503"
    assert response.headers["X-Request-ID"]
    client.app.state.database = object()

    def broken(self, query):
        raise OperationalError("private query", {"password": "private param"}, Exception("secret"))

    monkeypatch.setattr(ReadService, "datasets", broken)
    response = client.get("/api/v1/datasets")
    assert response.status_code == 503
    assert "private" not in response.text and "secret" not in response.text


def test_data_contract_openapi(client):
    response = client.get("/openapi.json")
    paths = response.json()["paths"]
    for path in [
        "/api/v1/datasets",
        "/api/v1/datasets/{slug}",
        "/api/v1/datasets/{slug}/transactions",
        "/api/v1/datasets/{slug}/import-batches",
    ]:
        assert "get" in paths[path] and "post" not in paths[path]
    assert client.post("/api/v1/datasets").status_code == 405


@pytest.mark.parametrize(
    ("peer", "expected"),
    [("203.0.113.1", 403), ("unknown-peer", 403), ("127.0.0.1", 503), ("::1", 503)],
)
def test_loopback_peer_required(settings, peer, expected):
    cfg = Settings(_env_file=None, **(settings.model_dump() | {"app_env": "development"}))
    with TestClient(create_app(cfg), client=(peer, 12345)) as http:
        assert http.get("/api/v1/datasets").status_code == expected
