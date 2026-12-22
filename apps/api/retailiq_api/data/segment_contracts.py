"""Versioned, descriptive customer scoring contracts."""

from decimal import Decimal
from enum import StrEnum
from typing import Literal

from pydantic import BaseModel, Field

from .analytics_contracts import ProductPoint, SeriesPoint
from .customer_contracts import (
    CustomerFeature,
    CustomerFeaturePageQuery,
    CustomerFeatureScope,
)

SCORING_VERSION = "rfm-midrank-v1"


class Segment(StrEnum):
    CHAMPIONS = "champions"
    RECENT_REPEAT = "recent_repeat"
    RECENT_BUYERS = "recent_buyers"
    LESS_RECENT_HIGH_VALUE = "less_recent_high_value"
    LESS_RECENT_REPEAT = "less_recent_repeat"
    LESS_RECENT_BUYERS = "less_recent_buyers"
    MID_RECENCY_REPEAT = "mid_recency_repeat"
    MID_RECENCY = "mid_recency"


class SegmentPageQuery(CustomerFeaturePageQuery):
    segment: Segment | None = None


class RFMScore(BaseModel):
    recency: int = Field(ge=1, le=5)
    frequency: int = Field(ge=1, le=5)
    monetary: int = Field(ge=1, le=5)
    total: int = Field(ge=3, le=15)
    code: str = Field(pattern=r"^[1-5]{3}$")


class ScoredCustomer(CustomerFeature):
    scores: RFMScore
    segment: Segment
    cohort_size: int = Field(ge=1)


class SegmentScope(CustomerFeatureScope):
    scoring_version: Literal["rfm-midrank-v1"] = SCORING_VERSION


class SegmentPage(SegmentScope):
    segment: Segment | None
    limit: int
    items: list[ScoredCustomer]
    next_cursor: str | None


class SegmentDetail(SegmentScope):
    customer: ScoredCustomer


class SegmentBucket(BaseModel):
    segment: Segment
    customer_count: int = Field(ge=0)
    sale_orders: int = Field(ge=0)
    net_revenue: Decimal


class SegmentSummary(SegmentScope):
    cohort_size: int = Field(ge=0)
    sale_orders: int = Field(ge=0)
    net_revenue: Decimal
    segments: list[SegmentBucket]


class CustomerProfile(SegmentDetail):
    """One consistent snapshot of scored features and bounded behavioral analytics."""

    activity: list[SeriesPoint] = Field(max_length=366)
    products: list[ProductPoint] = Field(max_length=10)
    products_truncated: bool
