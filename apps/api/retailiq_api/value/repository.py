"""Temporal customer spending outcomes using line-backed sale amounts."""

from datetime import timedelta

from sqlalchemy import func, select

from ..data.analytics_repository import order_scope
from ..data.customer_contracts import CustomerFeatureQuery
from ..data.customer_repository import cohort_feature_statement
from ..data.customer_service import feature
from ..data.models import Order, OrderItem
from ..ml.model import MAX_CUSTOMERS
from ..ml.repository import window
from .model import example


def examples(session, dataset_id, cutoff, plan):
    q = window(cutoff, plan.lookback)
    cohort = (
        cohort_feature_statement(dataset_id, q)
        .order_by("customer_id")
        .limit(MAX_CUSTOMERS + 1)
        .subquery()
    )
    future = CustomerFeatureQuery(start=cutoff, end=cutoff + timedelta(days=plan.horizon))
    target = (
        select(func.coalesce(func.sum(OrderItem.quantity * OrderItem.unit_price), 0))
        .select_from(Order)
        .join(
            OrderItem, (OrderItem.dataset_id == Order.dataset_id) & (OrderItem.order_id == Order.id)
        )
        .where(
            *order_scope(dataset_id, future),
            Order.customer_id == cohort.c.customer_id,
            Order.kind == "sale",
        )
        .correlate(cohort)
        .scalar_subquery()
    )
    rows = (
        session.execute(select(cohort, target.label("future_gross")).order_by(cohort.c.customer_id))
        .mappings()
        .all()
    )
    if len(rows) > MAX_CUSTOMERS:
        raise ValueError("Cohort exceeds offline training limit")
    return [example(feature(row, q), row["future_gross"], plan) for row in rows]
