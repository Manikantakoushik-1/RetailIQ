"""Date-bounded, dataset-scoped retail analytics response and query contracts."""

import re
from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

MAX_WINDOW_DAYS = 366
MIN_DATE = date(1900, 1, 1)
MAX_DATE = date(2101, 1, 1)
ISO_DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")


class AnalyticsQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    start: date = Field(description="Inclusive UTC calendar date (YYYY-MM-DD)")
    end: date = Field(description="Exclusive UTC calendar date (YYYY-MM-DD)")
    country: str | None = Field(default=None, min_length=1, max_length=100)

    @field_validator("start", "end", mode="before")
    @classmethod
    def exact_date(cls, value):
        if isinstance(value, date) and not isinstance(value, datetime):
            return value
        if not isinstance(value, str) or not ISO_DATE.fullmatch(value):
            raise ValueError("Use YYYY-MM-DD, a UTC calendar date")
        try:
            return date.fromisoformat(value)
        except ValueError:
            raise ValueError("Invalid calendar date") from None

    @field_validator("country")
    @classmethod
    def country_text(cls, value):
        if value is not None and (
            value.strip() != value
            or not value.strip()
            or any(ord(char) < 32 or 127 <= ord(char) <= 159 for char in value)
        ):
            raise ValueError("Country must be nonempty text without control characters")
        return value

    @model_validator(mode="after")
    def bounded_window(self):
        if not MIN_DATE <= self.start < self.end <= MAX_DATE:
            raise ValueError("Require start < end, within 1900-01-01 to 2101-01-01")
        if (self.end - self.start).days > MAX_WINDOW_DAYS:
            raise ValueError("Analytics windows are limited to 366 days")
        return self


Granularity = Literal["day", "week", "month"]


class SeriesQuery(AnalyticsQuery):
    granularity: Granularity = "day"


class BreakdownQuery(AnalyticsQuery):
    limit: int = Field(default=10, ge=1, le=100)


class Metrics(BaseModel):
    gross_sales: Decimal = Field(
        description="Positive sale-line amount; exact decimal string in JSON"
    )
    return_amount: Decimal = Field(description="Positive return-line amount")
    net_revenue: Decimal = Field(description="Gross sales minus return amount")
    sale_orders: int
    return_orders: int
    transactions: int
    line_items: int
    units_sold: str = Field(description="Exact integer string")
    units_returned: str = Field(description="Exact integer string")
    net_units: str = Field(description="Signed exact integer string")


class AnalyticsScope(BaseModel):
    dataset_slug: str
    currency: str
    start: date
    end: date
    country: str | None
    timezone: Literal["UTC"] = "UTC"


class SummaryView(AnalyticsScope):
    metrics: Metrics
    average_sale_order_value: Decimal | None = Field(
        description="Gross sales divided by sale orders, rounded half-up to 4 places; null if none"
    )


class SeriesPoint(BaseModel):
    bucket_start: date
    metrics: Metrics


class SeriesView(AnalyticsScope):
    granularity: Granularity
    points: list[SeriesPoint]


class CountryPoint(BaseModel):
    country: str | None
    metrics: Metrics


class CountryView(AnalyticsScope):
    limit: int
    truncated: bool
    items: list[CountryPoint]


class ProductPoint(BaseModel):
    product_id: str
    name: str | None
    category: str | None
    metrics: Metrics


class ProductView(AnalyticsScope):
    limit: int
    truncated: bool
    items: list[ProductPoint]


class CustomerView(AnalyticsScope):
    identified_sale_customers: int
    repeat_sale_customers: int
    sale_orders_with_customer: int
    anonymous_sale_orders: int
    repeat_customer_rate: Decimal | None = Field(
        description="Share of identified sale customers with at least two sale orders in this window; "
        "rounded half-up to 4 places, null if none"
    )
