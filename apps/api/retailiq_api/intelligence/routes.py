"""Canonical, dataset-scoped customer API. Existing phase routes remain compatible."""

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query
from pydantic import Field

from ..data.analytics_contracts import AnalyticsQuery, SummaryView
from ..data.analytics_service import AnalyticsService
from ..data.customer_contracts import CustomerFeatureQuery
from ..data.customer_routes import CustomerID
from ..data.read_contracts import ErrorEnvelope
from ..data.read_cursor import MAX_ID
from ..data.read_routes import Service, Slug, execute
from ..data.segment_contracts import CustomerProfile
from ..data.segment_service import SegmentationService
from ..ml import routes as churn
from ..ml.model import Strict
from ..recommendations import routes as rec
from ..value import routes as value

router = APIRouter(
    prefix="/datasets/{slug}",
    tags=["integrated intelligence"],
    responses={
        403: {"model": ErrorEnvelope, "description": "Loopback access required"},
        404: {"model": ErrorEnvelope, "description": "Dataset or eligible customer not found"},
        409: {"model": ErrorEnvelope, "description": "Pinned model not active"},
        422: {"model": ErrorEnvelope, "description": "Invalid scope or cutoff"},
        503: {"model": ErrorEnvelope, "description": "Database or artifact unavailable"},
    },
)


class RecommendationQuery(Strict):
    model_id: str = Field(pattern=r"^[a-f0-9]{64}$")
    limit: int = Field(default=5, ge=1, le=20)


class CustomerRecommendations(rec.Page):
    customer_id: str


def key(customer_id: str):
    result = int(customer_id)
    if result > MAX_ID:
        raise HTTPException(status_code=422)
    return result


@router.get("/customers/{customer_id}", response_model=CustomerProfile)
def customer(
    slug: Slug,
    customer_id: CustomerID,
    query: Annotated[CustomerFeatureQuery, Query()],
    reader: Service,
):
    result = execute(lambda: SegmentationService(reader).profile(slug, key(customer_id), query))
    if result is None:
        raise HTTPException(status_code=404)
    return result


@router.get("/customers/{customer_id}/churn", response_model=churn.PredictionDetail)
def customer_churn(
    slug: Slug,
    customer_id: CustomerID,
    query: Annotated[churn.PredictionRequest, Query()],
    reader: Service,
):
    return execute(lambda: churn.predict_customer(reader, slug, key(customer_id), query))


@router.get("/customers/{customer_id}/value", response_model=value.PredictionDetail)
def customer_value(
    slug: Slug,
    customer_id: CustomerID,
    query: Annotated[value.PredictionRequest, Query()],
    reader: Service,
):
    return execute(lambda: value.predict_customer(reader, slug, key(customer_id), query))


@router.get("/customers/{customer_id}/recommendations", response_model=CustomerRecommendations)
def customer_recommendations(
    slug: Slug,
    customer_id: CustomerID,
    query: Annotated[RecommendationQuery, Query()],
    reader: Service,
):
    q = rec.Search(customer_id=key(customer_id), **query.model_dump())
    page = execute(lambda: rec.recommendations(reader, slug, q))
    return CustomerRecommendations(customer_id=customer_id, **page.model_dump())


@router.get("/analytics/revenue", response_model=SummaryView)
def revenue(slug: Slug, query: Annotated[AnalyticsQuery, Query()], reader: Service):
    return execute(lambda: AnalyticsService(reader).summary(slug, query))
