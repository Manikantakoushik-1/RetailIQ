import os
from pathlib import Path

import pytest
from dotenv import dotenv_values
from fastapi.testclient import TestClient
from sqlalchemy.engine import make_url

from retailiq_api.config import Settings
from retailiq_api.factory import create_app


@pytest.fixture
def settings():
    return Settings(
        _env_file=None,
        app_name="RetailIQ",
        app_env="test",
        app_debug=False,
        app_version="0.1.0",
        api_host="127.0.0.1",
        api_port=8001,
        api_prefix="/api/v1",
        frontend_url="http://localhost:5174",
        database_url=None,
    )


@pytest.fixture
def app(settings):
    app = create_app(settings)

    @app.get("/_test/validate")
    async def validate(count: int):
        return {"count": count}

    @app.get("/_test/fail")
    async def fail():
        raise RuntimeError("private diagnostic must not leak")

    return app


@pytest.fixture
def client(app):
    with TestClient(app) as client:
        yield client


ROOT = Path(__file__).resolve().parents[3]


@pytest.fixture(scope="module")
def test_url():
    # The full quality suite fails closed when the isolated database is absent.
    value = os.getenv("RETAILIQ_TEST_DATABASE_URL") or dotenv_values(
        ROOT / "infra/data/.env.data"
    ).get("RETAILIQ_TEST_DATABASE_URL")
    if not value:
        pytest.fail("Start the Module 2.1 database or set RETAILIQ_TEST_DATABASE_URL")
    try:
        settings = Settings(_env_file=None, app_env="test", database_url=value)
        url = make_url(settings.database_url.get_secret_value())
    except ValueError:
        pytest.fail("Invalid PostgreSQL test database configuration", pytrace=False)
    if url.database != "retailiq_test":
        pytest.fail("Integration tests require the dedicated retailiq_test database", pytrace=False)
    return url
