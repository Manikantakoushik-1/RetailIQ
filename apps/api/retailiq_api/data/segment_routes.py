"""Development-only customer segment reads."""

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query

from .customer_contracts import CustomerFeatureQuery
from .customer_routes import CustomerID
from .read_contracts import ErrorEnvelope
from .read_cursor import MAX_ID
from .read_routes import Service, Slug, execute
from .segment_contracts import (
    CustomerProfile,
    SegmentDetail,
    SegmentPage,
    SegmentPageQuery,
    SegmentSummary,
)
from .segment_service import SegmentationService

router = APIRouter(
    prefix="/datasets/{slug}/customer-segments",
    tags=["customer intelligence"],
    responses={
        400: {"model": ErrorEnvelope, "description": "Invalid continuation cursor"},
        403: {"model": ErrorEnvelope, "description": "Development API requires a loopback peer"},
        404: {"model": ErrorEnvelope, "description": "Dataset or eligible customer not found"},
        422: {"model": ErrorEnvelope, "description": "Invalid request parameters"},
        503: {"model": ErrorEnvelope, "description": "Database unavailable"},
    },
)


@router.get("", response_model=SegmentPage)
def customer_segments(slug: Slug, query: Annotated[SegmentPageQuery, Query()], reader: Service):
    return execute(lambda: SegmentationService(reader).page(slug, query))


@router.get("/summary", response_model=SegmentSummary)
def segment_summary(slug: Slug, query: Annotated[CustomerFeatureQuery, Query()], reader: Service):
    return execute(lambda: SegmentationService(reader).summary(slug, query))


@router.get("/{customer_id}", response_model=SegmentDetail)
def customer_segment(
    slug: Slug,
    customer_id: CustomerID,
    query: Annotated[CustomerFeatureQuery, Query()],
    reader: Service,
):
    key = int(customer_id)
    if key > MAX_ID:
        raise HTTPException(status_code=422)
    result = execute(lambda: SegmentationService(reader).detail(slug, key, query))
    if result is None:
        raise HTTPException(status_code=404)
    return result


@router.get("/{customer_id}/profile", response_model=CustomerProfile)
def customer_profile(
    slug: Slug,
    customer_id: CustomerID,
    query: Annotated[CustomerFeatureQuery, Query()],
    reader: Service,
):
    key = int(customer_id)
    if key > MAX_ID:
        raise HTTPException(status_code=422)
    result = execute(lambda: SegmentationService(reader).profile(slug, key, query))
    if result is None:
        raise HTTPException(status_code=404)
    return result
