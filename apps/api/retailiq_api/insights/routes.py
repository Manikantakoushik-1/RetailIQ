"""Evidence-first, read-only business decision support; no external AI provider."""

from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal, localcontext
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import Field, model_validator
from sqlalchemy import Date, cast, func, select

from ..data import analytics_repository as repository
from ..data.analytics_contracts import MIN_DATE, AnalyticsQuery, BreakdownQuery, Metrics
from ..data.analytics_service import metrics
from ..data.customer_repository import cohort_feature_statement
from ..data.customer_service import feature
from ..data.models import Order, OrderItem
from ..data.read_routes import Service, Slug, execute
from ..data.read_service import require_dataset
from ..ml import routes as churn
from ..ml.model import MAX_CUSTOMERS, Strict, probability, vector
from ..ml.repository import last_event, window

router = APIRouter(prefix="/datasets/{slug}/business-insights", tags=["business insights"])
VERSION = "business-insights-v1"
MIN_COHORT = 20
MIN_ORDERS = 20


class InsightsQuery(AnalyticsQuery):
    @model_validator(mode="after")
    def previous_in_bounds(self):
        if self.start - (self.end - self.start) < MIN_DATE:
            raise ValueError("The preceding equal-length window must start on or after 1900-01-01")
        return self


class LeadingProduct(Strict):
    product_id: str
    name: str | None
    gross_sales: Decimal
    net_revenue: Decimal
    gross_share: Decimal


class ChurnEvidence(Strict):
    model_id: str
    data_kind: Literal["observed", "synthetic"]
    lookback_start: date
    as_of: date
    observed_through: date
    horizon: int
    threshold: float
    flagged: int = Field(ge=0, le=MAX_CUSTOMERS)
    flagged_share: Decimal


class ChurnContext(Strict):
    state: Literal[
        "ready",
        "country_filtered",
        "not_active",
        "unavailable",
        "cutoff_not_supported",
        "insufficient_cohort",
        "cohort_limit_exceeded",
    ]
    cohort_size: int | None = Field(default=None, ge=0, le=MAX_CUSTOMERS + 1)
    evidence: ChurnEvidence | None = None


Signal = Literal[
    "review_returns",
    "revenue_decline",
    "review_model_risk",
    "review_repeat_purchase",
    "review_product_concentration",
    "revenue_growth",
]
Comparison = Literal[
    "comparable", "outside_observed_range", "missing_activity", "nonpositive_baseline"
]


class InsightReport(Strict):
    rule_version: Literal["business-insights-v1"] = VERSION
    dataset_id: str
    dataset_slug: str
    currency: str
    start: date
    end: date
    country: str | None
    timezone: Literal["UTC"] = "UTC"
    previous_start: date
    first_event_day: date | None
    latest_event_day: date | None
    current: Metrics
    previous: Metrics
    comparison: Comparison
    net_change_ratio: Decimal | None
    return_ratio: Decimal | None
    identified_customers: int = Field(ge=0)
    repeat_customers: int = Field(ge=0)
    repeat_ratio: Decimal | None
    leading_product: LeadingProduct | None
    churn: ChurnContext
    signals: list[Signal] = Field(max_length=5)


def ratio(numerator, denominator):
    if denominator <= 0:
        return None
    with localcontext() as ctx:
        ctx.prec = max(50, len(str(numerator)) + len(str(denominator)) + 15)
        return (Decimal(numerator) / Decimal(denominator)).quantize(
            Decimal("0.0001"), rounding=ROUND_HALF_UP
        )


def first_event(session, dataset_id):
    # Same line-backed UTC definition as the existing last-event helper.
    return session.scalar(
        select(cast(func.timezone("UTC", Order.ordered_at), Date))
        .select_from(Order)
        .where(
            Order.dataset_id == dataset_id,
            select(1)
            .select_from(OrderItem)
            .where(OrderItem.dataset_id == dataset_id, OrderItem.order_id == Order.id)
            .correlate(Order)
            .exists(),
        )
        .order_by(Order.ordered_at.asc(), Order.id.asc())
        .limit(1)
    )


def compare(current, previous, first, latest, previous_start, end):
    # Endpoint dates are sanity checks, not a claim of continuous ingestion.
    if (
        first is None
        or latest is None
        or first > previous_start
        or latest < end - timedelta(days=1)
    ):
        return "outside_observed_range", None
    if not current.transactions or not previous.transactions:
        return "missing_activity", None
    if previous.net_revenue <= 0:
        return "nonpositive_baseline", None
    with localcontext() as ctx:
        ctx.prec = max(50, len(str(current.net_revenue)) + len(str(previous.net_revenue)) + 15)
        return "comparable", ratio(current.net_revenue - previous.net_revenue, previous.net_revenue)


def model_context(session, dataset, query, latest):
    # Never apply the dataset-wide training model to a country-filtered cohort.
    if query.country is not None:
        return ChurnContext(state="country_filtered")
    try:
        active = churn.active(dataset)
    except HTTPException as error:
        if error.status_code != 503:
            raise
        return ChurnContext(state="unavailable")
    if active is None:
        return ChurnContext(state="not_active")
    model_id, model = active
    plan = model.plan
    cutoff = query.end
    if (
        cutoff < plan.observed_through
        or cutoff < MIN_DATE + timedelta(days=plan.lookback)
        or latest is None
        or latest < cutoff - timedelta(days=1)
    ):
        return ChurnContext(state="cutoff_not_supported")
    # Use the same feature definition, lookback and threshold as the serving API.
    scope = window(cutoff, plan.lookback)
    rows = (
        session.execute(
            cohort_feature_statement(dataset.id, scope)
            .order_by("customer_id")
            .limit(MAX_CUSTOMERS + 1)
        )
        .mappings()
        .all()
    )
    n = len(rows)
    if n > MAX_CUSTOMERS:
        return ChurnContext(state="cohort_limit_exceeded", cohort_size=n)
    if n < MIN_COHORT:
        return ChurnContext(state="insufficient_cohort", cohort_size=n)
    flagged = sum(
        probability(model.parameters, vector(feature(row, scope).rfm)) >= model.threshold
        for row in rows
    )
    return ChurnContext(
        state="ready",
        cohort_size=n,
        evidence=ChurnEvidence(
            model_id=model_id,
            data_kind=plan.data_kind,
            lookback_start=scope.start,
            as_of=cutoff,
            observed_through=plan.observed_through,
            horizon=plan.horizon,
            threshold=model.threshold,
            flagged=flagged,
            flagged_share=ratio(flagged, n),
        ),
    )


def signal_codes(current, change, returns, identified, repeat, product, context):
    # Stable ordering: operational review, risk, opportunity. Heuristics, not
    # statistically validated alerts, causal conclusions or ROI estimates.
    signals = []
    if (returns is not None and returns >= Decimal("0.10")) or (
        current.gross_sales == 0 and current.return_amount > 0
    ):
        signals.append("review_returns")
    if change is not None and change <= Decimal("-0.10"):
        signals.append("revenue_decline")
    if context.evidence is not None and context.evidence.flagged_share >= Decimal("0.25"):
        signals.append("review_model_risk")
    if identified >= MIN_COHORT and repeat is not None and repeat < Decimal("0.25"):
        signals.append("review_repeat_purchase")
    if (
        current.sale_orders >= MIN_ORDERS
        and product is not None
        and product.gross_share >= Decimal("0.50")
    ):
        signals.append("review_product_concentration")
    if change is not None and change >= Decimal("0.10"):
        signals.append("revenue_growth")
    return signals


def report(reader, slug, query):
    # Single repeatable-read transaction; the immutable model artifact is loaded once.
    with reader.snapshot() as session:
        dataset = require_dataset(session, slug)
        previous_start = query.start - (query.end - query.start)
        prior = AnalyticsQuery(start=previous_start, end=query.start, country=query.country)
        current = metrics(repository.summary(session, dataset.id, query))
        previous = metrics(repository.summary(session, dataset.id, prior))
        first = first_event(session, dataset.id)
        latest = last_event(session, dataset.id)
        comparison, change = compare(current, previous, first, latest, previous_start, query.end)
        customers = repository.customers(session, dataset.id, query)
        identified = int(customers["identified_sale_customers"])
        repeat = int(customers["repeat_sale_customers"])
        repeat_ratio = ratio(repeat, identified)
        returns = ratio(current.return_amount, current.gross_sales)
        product = None
        if current.gross_sales > 0:
            product_query = BreakdownQuery(**query.model_dump(), limit=1)
            rows = repository.products(session, dataset.id, product_query)
            if rows and rows[0]["net_revenue"] > 0:
                top = rows[0]
                product = LeadingProduct(
                    product_id=top["external_id"],
                    name=top["name"],
                    gross_sales=top["gross_sales"],
                    net_revenue=top["net_revenue"],
                    gross_share=ratio(top["gross_sales"], current.gross_sales),
                )
        context = model_context(session, dataset, query, latest)
        return InsightReport(
            dataset_id=str(dataset.id),
            dataset_slug=slug,
            currency=dataset.currency,
            start=query.start,
            end=query.end,
            country=query.country,
            previous_start=previous_start,
            first_event_day=first,
            latest_event_day=latest,
            current=current,
            previous=previous,
            comparison=comparison,
            net_change_ratio=change,
            return_ratio=returns,
            identified_customers=identified,
            repeat_customers=repeat,
            repeat_ratio=repeat_ratio,
            leading_product=product,
            churn=context,
            signals=signal_codes(
                current, change, returns, identified, repeat_ratio, product, context
            ),
        )


@router.get("", response_model=InsightReport)
def business_insights(slug: Slug, query: Annotated[InsightsQuery, Query()], reader: Service):
    return execute(lambda: report(reader, slug, query))
