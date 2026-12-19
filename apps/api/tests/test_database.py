from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy.exc import OperationalError

from retailiq_api.config import Settings
from retailiq_api.data.database import Database
from retailiq_api.factory import create_app

VALID = "postgresql+psycopg://unit_user:unit-password@127.0.0.1:5433/retailiq"


def test_database_secret_and_bounded_pool(settings):
    cfg = Settings(_env_file=None, **(settings.model_dump() | {"database_url": VALID}))
    assert "unit-password" not in repr(cfg)
    assert "unit-password" not in cfg.model_dump_json()
    database = Database.from_settings(cfg)
    try:
        assert database.engine.pool.size() == 5
        assert database.engine.pool.checkedout() == 0
        assert database.engine.hide_parameters is True
    finally:
        database.close()


@pytest.mark.parametrize(
    "url",
    [
        "sqlite:///retailiq.db",
        "postgresql://user:pass@localhost/db",
        "postgresql+psycopg://user@localhost/db",
        "postgresql+psycopg://user:pass@localhost",
        "postgresql+psycopg://user:pass@localhost/db?options=unsafe",
        "postgresql+psycopg://user:pass@localhost/db?sslmode=invalid",
        "postgresql+psycopg://user:pass@localhost:bad/db",
        "not-a-url",
    ],
)
def test_invalid_database_url(settings, url):
    with pytest.raises(ValidationError) as error:
        Settings(_env_file=None, **(settings.model_dump() | {"database_url": url}))
    assert url not in str(error.value)


@pytest.mark.parametrize("url", [None, VALID + "?sslmode=require"])
def test_production_requires_configured_tls_database(settings, url):
    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            **(
                settings.model_dump()
                | {
                    "app_env": "production",
                    "frontend_url": "https://retail.example",
                    "database_url": url,
                }
            ),
        )


@pytest.mark.parametrize(
    "overrides", [{"db_pool_size": 0}, {"db_max_overflow": -1}, {"db_statement_timeout_ms": 0}]
)
def test_database_pool_settings_are_bounded(settings, overrides):
    with pytest.raises(ValidationError):
        Settings(_env_file=None, **(settings.model_dump() | overrides))


@pytest.mark.parametrize(
    ("state", "status"),
    [("ok", 200), ("unavailable", 503), ("schema_not_ready", 503)],
)
def test_readiness_uses_dependency_probe_and_closes_pool(settings, monkeypatch, state, status):
    cfg = Settings(_env_file=None, **(settings.model_dump() | {"database_url": VALID}))
    database = Mock(spec=Database)
    database.readiness.return_value = state
    monkeypatch.setattr(Database, "from_settings", lambda _: database)
    with TestClient(create_app(cfg)) as client:
        response = client.get("/health/ready")
        assert response.status_code == status
        assert response.json() == {
            "status": "ready" if status == 200 else "not_ready",
            "checks": {"application": "ok", "database": state},
        }
        assert client.get("/health/live").status_code == 200
        assert client.get("/api/v1/status").status_code == 200
        assert response.headers["X-Request-ID"]
    database.close.assert_called_once_with()


def test_readiness_sanitizes_driver_errors():
    engine = Mock()
    engine.connect.side_effect = OperationalError(
        "SELECT 1", {"password": "private"}, Exception("secret")
    )
    database = Database(engine)
    assert database.readiness() == "unavailable"


def test_database_creation_requires_configuration(settings):
    with pytest.raises(ValueError, match="not configured"):
        Database.from_settings(settings)
