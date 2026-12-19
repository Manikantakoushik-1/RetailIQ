import pytest
from fastapi.testclient import TestClient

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
