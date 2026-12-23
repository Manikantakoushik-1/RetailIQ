"""Read bounded historical examples without using future values as features."""

from datetime import date, timedelta

from sqlalchemy import Date, cast, func, select

from ..data.analytics_repository import order_scope
from ..data.customer_contracts import CustomerFeatureQuery
from ..data.customer_repository import cohort_feature_statement
from ..data.customer_service import feature
from ..data.models import Order, OrderItem
from .model import MAX_CUSTOMERS, vector


def window(cutoff, lookback):
    return CustomerFeatureQuery(start=cutoff - timedelta(days=lookback), end=cutoff)


def last_event(session, dataset_id):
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
        .order_by(Order.ordered_at.desc(), Order.id.desc())
        .limit(1)
    )


def examples(session, dataset_id, cutoff, lookback, horizon):
    query = window(cutoff, lookback)
    cohort = (
        cohort_feature_statement(dataset_id, query)
        .order_by("customer_id")
        .limit(MAX_CUSTOMERS + 1)
        .subquery()
    )
    future = CustomerFeatureQuery(start=cutoff, end=cutoff + timedelta(days=horizon))
    has_line = (
        select(1)
        .select_from(OrderItem)
        .where(OrderItem.dataset_id == dataset_id, OrderItem.order_id == Order.id)
        .correlate(Order)
        .exists()
    )
    has_future_sale = (
        select(1)
        .select_from(Order)
        .where(
            *order_scope(dataset_id, future),
            Order.customer_id == cohort.c.customer_id,
            Order.kind == "sale",
            has_line,
        )
        .correlate(cohort)
        .exists()
    )
    rows = (
        session.execute(
            select(cohort, has_future_sale.label("returned")).order_by(cohort.c.customer_id)
        )
        .mappings()
        .all()
    )
    if len(rows) > MAX_CUSTOMERS:
        raise ValueError("Cohort exceeds offline training limit; no silent sampling")
    return [(vector(feature(row, query).rfm), int(not row["returned"])) for row in rows]


def coverage_available(session, dataset_id, through: date):
    last = last_event(session, dataset_id)
    # This is a sanity check, not proof of complete event ingestion.
    return last is not None and last >= through - timedelta(days=1)
