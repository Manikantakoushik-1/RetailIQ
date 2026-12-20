"""Development-only customer feature reads. Reuses access and error guards."""

from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Query

from .customer_contracts import (
    CustomerFeatureDetail,
    CustomerFeaturePage,
    CustomerFeaturePageQuery,
    CustomerFeatureQuery,
)
from .customer_service import CustomerFeatureService
from .read_contracts import ErrorEnvelope
from .read_cursor import MAX_ID
from .read_routes import Service, Slug, execute

router = APIRouter(
    prefix="/datasets/{slug}/customer-features",
    tags=["customer intelligence"],
    responses={
        400: {"model": ErrorEnvelope, "description": "Invalid continuation cursor"},
        403: {"model": ErrorEnvelope, "description": "Development API requires a loopback peer"},
        404: {"model": ErrorEnvelope, "description": "Dataset or eligible customer not found"},
        422: {"model": ErrorEnvelope, "description": "Invalid request parameters"},
        503: {"model": ErrorEnvelope, "description": "Database unavailable"},
    },
)
CustomerID = Annotated[str, Path(min_length=1, max_length=19, pattern=r"^[1-9][0-9]{0,18}$")]


@router.get("", response_model=CustomerFeaturePage)
def customer_features(
    slug: Slug, query: Annotated[CustomerFeaturePageQuery, Query()], reader: Service
):
    return execute(lambda: CustomerFeatureService(reader).page(slug, query))


@router.get("/{customer_id}", response_model=CustomerFeatureDetail)
def customer_feature(
    slug: Slug,
    customer_id: CustomerID,
    query: Annotated[CustomerFeatureQuery, Query()],
    reader: Service,
):
    key = int(customer_id)
    if key > MAX_ID:
        raise HTTPException(status_code=422)
    result = execute(lambda: CustomerFeatureService(reader).detail(slug, key, query))
    if result is None:
        raise HTTPException(status_code=404)
    return result
