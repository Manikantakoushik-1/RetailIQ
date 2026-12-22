import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy.exc import OperationalError

from retailiq_api.config import Settings
from retailiq_api.data.segment_contracts import RFMScore, Segment, SegmentPageQuery
from retailiq_api.data.segment_service import SegmentationService
from retailiq_api.factory import create_app

WINDOW = {"start": "2025-01-01", "end": "2025-01-04"}
URL = "/api/v1/datasets/retail-demo/customer-segments"
SUFFIXES = ["", "/summary", "/1", "/1/profile"]


@pytest.mark.parametrize(
    "override",
    [
        {"segment": "unknown"},
        {"segment": "CHAMPIONS"},
        {"segment": ""},
        {"limit": 0},
        {"limit": 101},
        {"cursor": ""},
        {"cursor": "x" * 513},
        {"start": "2025-02-30"},
        {"end": "2025-01-01"},
        {"end": "2027-01-01"},
        {"country": " UK"},
        {"sort": "scores"},
    ],
)
def test_page_rejects_invalid_input(override):
    with pytest.raises(ValidationError):
        SegmentPageQuery(**(WINDOW | override))


@pytest.mark.parametrize("segment", list(Segment))
def test_all_filter_values_are_valid(segment):
    assert SegmentPageQuery(**WINDOW, segment=segment.value).segment == segment


@pytest.mark.parametrize(
    "override",
    [
        {"recency": 0},
        {"frequency": 6},
        {"monetary": -1},
        {"total": 2},
        {"total": 16},
        {"code": "600"},
        {"code": "33"},
    ],
)
def test_score_bounds(override):
    with pytest.raises(ValidationError):
        RFMScore(
            **({"recency": 3, "frequency": 3, "monetary": 3, "total": 9, "code": "333"} | override)
        )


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
def test_not_mounted_outside_loopback_development(settings, overrides):
    cfg = Settings(_env_file=None, **(settings.model_dump() | overrides))
    with TestClient(create_app(cfg)) as client:
        for suffix in SUFFIXES:
            assert client.get(URL + suffix, params=WINDOW).status_code == 404


def test_nonlocal_peer_denied(settings):
    cfg = Settings(_env_file=None, **(settings.model_dump() | {"app_env": "development"}))
    with TestClient(create_app(cfg), client=("203.0.113.1", 12345)) as client:
        for suffix in SUFFIXES:
            assert client.get(URL + suffix, params=WINDOW).status_code == 403


def test_openapi_and_missing_connection(client):
    paths = client.get("/openapi.json").json()["paths"]
    for suffix, path in zip(
        SUFFIXES, ["", "/summary", "/{customer_id}", "/{customer_id}/profile"], strict=True
    ):
        assert set(paths["/api/v1/datasets/{slug}/customer-segments" + path]) == {"get"}
        assert client.get(URL + suffix, params=WINDOW).status_code == 503
    assert client.post(URL).status_code == 405


@pytest.mark.parametrize(
    "suffix,method",
    [("", "page"), ("/summary", "summary"), ("/1", "detail"), ("/1/profile", "profile")],
)
def test_sanitized_failures(client, monkeypatch, suffix, method):
    client.app.state.database = object()

    def fail(*args):
        raise OperationalError("private SQL", {"password": "private value"}, Exception("secret"))

    monkeypatch.setattr(SegmentationService, method, fail)
    result = client.get(URL + suffix, params=WINDOW)
    assert result.status_code == 503
    assert result.headers["X-Request-ID"] == result.json()["error"]["request_id"]
    assert "private" not in result.text and "secret" not in result.text


@pytest.mark.parametrize("suffix", ["/0", "/-1", "/01", "/9223372036854775808", "/invalid", "/1.0"])
def test_canonical_ids(client, suffix):
    client.app.state.database = object()
    assert client.get(URL + suffix, params=WINDOW).status_code == 422


@pytest.mark.parametrize("suffix", ["/summary", "/1", "/1/profile"])
def test_summary_and_detail_reject_paging_and_segment_filters(client, suffix):
    client.app.state.database = object()
    assert client.get(URL + suffix, params=WINDOW | {"segment": "mid_recency"}).status_code == 422
    assert client.get(URL + suffix, params=WINDOW | {"limit": 1}).status_code == 422
