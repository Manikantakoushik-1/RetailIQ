"""Development-only analytics: reuse Module 2.3's access and error boundaries."""

from typing import Annotated

from fastapi import APIRouter, Query

from .analytics_contracts import (
    AnalyticsQuery,
    BreakdownQuery,
    CountryView,
    CustomerView,
    ProductView,
    SeriesQuery,
    SeriesView,
    SummaryView,
)
from .analytics_service import AnalyticsService
from .read_contracts import ErrorEnvelope
from .read_routes import Service, Slug, execute

router = APIRouter(
    prefix="/datasets/{slug}/analytics",
    tags=["analytics"],
    responses={
        403: {"model": ErrorEnvelope, "description": "Development API requires a loopback peer"},
        404: {"model": ErrorEnvelope, "description": "Dataset not found"},
        422: {"model": ErrorEnvelope, "description": "Invalid request parameters"},
        503: {"model": ErrorEnvelope, "description": "Database unavailable"},
    },
)


@router.get("/summary", response_model=SummaryView)
def summary(slug: Slug, query: Annotated[AnalyticsQuery, Query()], reader: Service):
    return execute(lambda: AnalyticsService(reader).summary(slug, query))


@router.get("/series", response_model=SeriesView)
def series(slug: Slug, query: Annotated[SeriesQuery, Query()], reader: Service):
    return execute(lambda: AnalyticsService(reader).series(slug, query))


@router.get("/countries", response_model=CountryView)
def countries(slug: Slug, query: Annotated[BreakdownQuery, Query()], reader: Service):
    return execute(lambda: AnalyticsService(reader).countries(slug, query))


@router.get("/products", response_model=ProductView)
def products(slug: Slug, query: Annotated[BreakdownQuery, Query()], reader: Service):
    return execute(lambda: AnalyticsService(reader).products(slug, query))


@router.get("/customers", response_model=CustomerView)
def customers(slug: Slug, query: Annotated[AnalyticsQuery, Query()], reader: Service):
    return execute(lambda: AnalyticsService(reader).customers(slug, query))
