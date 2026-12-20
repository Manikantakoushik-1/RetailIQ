"""Versioned, event-time-bounded customer feature contracts."""

from datetime import date
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field

from .analytics_contracts import MAX_WINDOW_DAYS, AnalyticsQuery, AnalyticsScope, Metrics

FEATURE_VERSION = "rfm-v1"


class CustomerFeatureQuery(AnalyticsQuery):
    """Same UTC and country semantics as the business analytics API."""


class CustomerFeaturePageQuery(CustomerFeatureQuery):
    limit: int = Field(default=25, ge=1, le=100)
    cursor: str | None = Field(default=None, min_length=1, max_length=512)


class RFMFeatures(BaseModel):
    recency_days: int = Field(
        ge=1,
        le=MAX_WINDOW_DAYS,
        description="Exclusive cutoff UTC date minus latest sale UTC date in the window",
    )
    frequency: int = Field(ge=1, description="Distinct line-backed sale orders in the window")
    monetary: Decimal = Field(description="Exact signed net revenue in the window")


class CustomerFeature(BaseModel):
    customer_id: str = Field(
        description="Internal customer key; not the source customer identifier"
    )
    first_sale_date: date = Field(description="First sale UTC date within this window")
    last_sale_date: date = Field(description="Last sale UTC date within this window")
    rfm: RFMFeatures
    metrics: Metrics
    average_sale_order_value: Decimal = Field(description="Gross sales per sale order, 4 decimals")


class CustomerFeatureScope(AnalyticsScope):
    feature_version: Literal["rfm-v1"] = FEATURE_VERSION


class CustomerFeaturePage(CustomerFeatureScope):
    limit: int
    items: list[CustomerFeature]
    next_cursor: str | None


class CustomerFeatureDetail(CustomerFeatureScope):
    customer: CustomerFeature
