from typing import Literal

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel

health_router = APIRouter(tags=["health"])
v1_router = APIRouter(tags=["system"])


class Liveness(BaseModel):
    status: Literal["alive"] = "alive"


class Readiness(BaseModel):
    status: Literal["ready", "not_ready"] = "ready"
    checks: dict[str, str]


class ServiceStatus(BaseModel):
    service: str
    version: str
    status: Literal["ok"] = "ok"


@health_router.get("/health/live", response_model=Liveness)
async def live() -> Liveness:
    return Liveness()


@health_router.get(
    "/health/ready",
    response_model=Readiness,
    responses={
        503: {"model": Readiness, "description": "Database unavailable or schema not ready"}
    },
)
def ready(request: Request, response: Response) -> Readiness:
    # Sync route: blocking psycopg work stays off the ASGI event loop.
    settings = request.app.state.settings
    database = request.app.state.database
    if settings.database_url is None and database is None:
        # Application-only mode is allowed only in development/test.
        return Readiness(checks={"application": "ok"})
    state = database.readiness() if database is not None else "unavailable"
    if state != "ok":
        response.status_code = 503
        return Readiness(status="not_ready", checks={"application": "ok", "database": state})
    return Readiness(checks={"application": "ok", "database": "ok"})


@v1_router.get("/status", response_model=ServiceStatus)
async def service_status(request: Request) -> ServiceStatus:
    settings = request.app.state.settings
    return ServiceStatus(service=settings.app_name, version=settings.app_version)
