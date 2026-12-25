"""Local-development read API. Not mounted in staging or production."""

from ipaddress import ip_address
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response
from sqlalchemy.exc import SQLAlchemyError

from ..logging_config import LOGGER
from .read_contracts import (
    BatchView,
    DatasetView,
    ErrorEnvelope,
    OrderQuery,
    Page,
    PageQuery,
    TransactionView,
)
from .read_cursor import InvalidCursor
from .read_service import DatasetNotFound, ReadService

router = APIRouter(
    prefix="/datasets",
    tags=["data"],
    responses={
        400: {"model": ErrorEnvelope, "description": "Invalid continuation cursor"},
        403: {
            "model": ErrorEnvelope,
            "description": "Development data API requires a loopback peer",
        },
        404: {"model": ErrorEnvelope, "description": "Dataset not found"},
        422: {"model": ErrorEnvelope, "description": "Invalid request parameters"},
        503: {"model": ErrorEnvelope, "description": "Database unavailable"},
    },
)
Slug = Annotated[str, Path(min_length=1, max_length=80, pattern=r"^[a-z0-9][a-z0-9_-]*$")]


def service(request: Request, response: Response) -> ReadService:
    response.headers["Cache-Control"] = "no-store"
    # Also deny non-local peers if Uvicorn is invoked with an overriding public bind.
    # The test-only name is Starlette TestClient's default in-process peer.
    peer = request.client.host if request.client else ""
    try:
        is_local = ip_address(peer).is_loopback
    except ValueError:
        is_local = peer == "testclient" and request.app.state.settings.app_env == "test"
    # Only the dedicated authenticated ASGI gateway can set this scope marker.
    # No request header, proxy address, or configuration flag grants this access.
    private_authenticated = (
        getattr(request.app.state, "private_gateway", False) is True
        and request.scope.get("retailiq.private_authenticated") is True
    )
    if not is_local and not private_authenticated:
        raise HTTPException(status_code=403)
    database = request.app.state.database
    if database is None:
        raise HTTPException(status_code=503)
    return ReadService(database)


Service = Annotated[ReadService, Depends(service)]


def execute(operation):
    try:
        return operation()
    except InvalidCursor:
        raise HTTPException(status_code=400) from None
    except DatasetNotFound:
        raise HTTPException(status_code=404) from None
    except SQLAlchemyError as error:
        # No SQL, connection parameters, query data or driver diagnostics in log/response.
        LOGGER.warning("data_query_unavailable", extra={"error_type": type(error).__name__})
        raise HTTPException(status_code=503) from None


@router.get("", response_model=Page[DatasetView])
def datasets(query: Annotated[PageQuery, Query()], reader: Service):
    return execute(lambda: reader.datasets(query))


@router.get("/{slug}", response_model=DatasetView)
def dataset(slug: Slug, reader: Service):
    return execute(lambda: reader.dataset(slug))


@router.get("/{slug}/transactions", response_model=Page[TransactionView])
def transactions(slug: Slug, query: Annotated[OrderQuery, Query()], reader: Service):
    return execute(lambda: reader.transactions(slug, query))


@router.get("/{slug}/import-batches", response_model=Page[BatchView])
def batches(slug: Slug, query: Annotated[PageQuery, Query()], reader: Service):
    return execute(lambda: reader.batches(slug, query))
