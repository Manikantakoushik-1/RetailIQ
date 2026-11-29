from typing import Literal

from fastapi import APIRouter, Request
from pydantic import BaseModel

health_router = APIRouter(tags=["health"])
v1_router = APIRouter(tags=["system"])


class Liveness(BaseModel):
    status: Literal["alive"] = "alive"


class Readiness(BaseModel):
    status: Literal["ready"] = "ready"
    checks: dict[str, str]


class ServiceStatus(BaseModel):
    service: str
    version: str
    status: Literal["ok"] = "ok"


@health_router.get("/health/live", response_model=Liveness)
async def live() -> Liveness:
    return Liveness()


@health_router.get("/health/ready", response_model=Readiness)
async def ready() -> Readiness:
    # Module 0.3 has no external dependencies. DB/queue probes come later.
    return Readiness(checks={"application": "ok"})


@v1_router.get("/status", response_model=ServiceStatus)
async def service_status(request: Request) -> ServiceStatus:
    settings = request.app.state.settings
    return ServiceStatus(service=settings.app_name, version=settings.app_version)
