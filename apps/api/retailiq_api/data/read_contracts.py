"""Typed query and response contracts for the development-only read API."""

from datetime import UTC, datetime
from decimal import Decimal
from typing import Generic, Literal, TypeVar

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator

from .ingestion_csv import TIMESTAMP

T = TypeVar("T")


class PageQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    limit: int = Field(default=25, ge=1, le=100)
    cursor: str | None = Field(default=None, min_length=1, max_length=512)


class OrderQuery(PageQuery):
    sort: Literal["newest", "oldest"] = "newest"
    kind: Literal["sale", "return"] | None = None
    country: str | None = Field(default=None, min_length=1, max_length=100)
    start: AwareDatetime | None = None
    end: AwareDatetime | None = None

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

    @field_validator("start", "end", mode="before")
    @classmethod
    def require_iso_datetime(cls, value):
        if value is None or isinstance(value, datetime):
            return value
        if not isinstance(value, str) or not TIMESTAMP.fullmatch(value):
            raise ValueError("Use ISO 8601 date-time with an explicit offset")
        try:
            parsed = datetime.fromisoformat(value)
        except ValueError:
            raise ValueError("Use ISO 8601 date-time with an explicit offset") from None
        return parsed

    @field_validator("start", "end")
    @classmethod
    def normalize_utc(cls, value):
        if value is None:
            return None
        try:
            return value.astimezone(UTC)
        except (OverflowError, ValueError):
            raise ValueError("Timestamp outside supported range") from None

    @model_validator(mode="after")
    def date_range(self):
        if self.start is not None and self.end is not None and self.start >= self.end:
            raise ValueError("start must be before end")
        return self


class Page(BaseModel, Generic[T]):
    items: list[T]
    next_cursor: str | None


class DatasetView(BaseModel):
    id: str
    slug: str
    name: str
    currency: str
    source_timezone: str
    created_at: AwareDatetime


class TransactionView(BaseModel):
    id: str
    order_id: str
    ordered_at: AwareDatetime
    kind: Literal["sale", "return"]
    country: str | None
    anonymous: bool
    item_count: int
    total_quantity: str
    gross_amount: Decimal
    net_amount: Decimal
    currency: str


class BatchView(BaseModel):
    id: str
    status: Literal["pending", "processing", "succeeded", "failed"]
    row_count: int
    accepted_rows: int
    rejected_rows: int
    duplicate_rows: int
    created_at: AwareDatetime
    completed_at: AwareDatetime | None


class ErrorDetail(BaseModel):
    code: str
    message: str
    request_id: str


class ErrorEnvelope(BaseModel):
    error: ErrorDetail
