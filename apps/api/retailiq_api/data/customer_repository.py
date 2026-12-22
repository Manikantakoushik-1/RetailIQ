"""Keyset customer selection followed by bounded, reusable order aggregation."""

from collections.abc import Sequence

from sqlalchemy import Date, cast, func, select
from sqlalchemy.orm import Session

from .analytics_repository import metric_columns, order_facts, order_scope
from .customer_contracts import CustomerFeaturePageQuery, CustomerFeatureQuery
from .models import Customer, Order, OrderItem
from .read_cursor import Position


def eligible_customer_statement(
    dataset_id: int, query: CustomerFeaturePageQuery, after: Position | None
):
    # Keyset over the existing (dataset_id, id) unique index. Existence of a
    # line-backed SALE determines eligibility, not mutable customer metadata.
    has_line = (
        select(1)
        .select_from(OrderItem)
        .where(OrderItem.dataset_id == dataset_id, OrderItem.order_id == Order.id)
        .correlate(Order)
        .exists()
    )
    has_sale = (
        select(1)
        .select_from(Order)
        .where(
            *order_scope(dataset_id, query),
            Order.customer_id == Customer.id,
            Order.kind == "sale",
            has_line,
        )
        .correlate(Customer)
        .exists()
    )
    statement = select(Customer.id).where(Customer.dataset_id == dataset_id, has_sale)
    if after is not None:
        statement = statement.where(Customer.id > after.id)
    return statement.order_by(Customer.id).limit(query.limit + 1)


def eligible_customers(
    session: Session, dataset_id: int, query: CustomerFeaturePageQuery, after: Position | None
):
    return session.scalars(eligible_customer_statement(dataset_id, query, after)).all()


def cohort_feature_statement(
    dataset_id: int, query: CustomerFeatureQuery, customer_ids: Sequence[int] | None = None
):
    # Restrict order aggregation BEFORE grouping. An inner line join deduplicates
    # order frequency; returns contribute amounts but cannot reset recency.
    facts = order_facts(dataset_id, query, customer_ids=customer_ids)
    values = metric_columns(facts)
    sale = facts.c.kind == "sale"
    utc_day = cast(func.timezone("UTC", facts.c.ordered_at), Date)
    return (
        select(
            facts.c.customer_id,
            func.min(utc_day).filter(sale).label("first_sale_date"),
            func.max(utc_day).filter(sale).label("last_sale_date"),
            *values.values(),
        )
        .select_from(facts)
        .where(facts.c.customer_id.is_not(None))
        .group_by(facts.c.customer_id)
        .having(values["sale_orders"] > 0)
    )


def feature_statement(dataset_id: int, query: CustomerFeatureQuery, customer_ids: Sequence[int]):
    facts = cohort_feature_statement(dataset_id, query, customer_ids).subquery()
    return select(facts).order_by(facts.c.customer_id)


def features(
    session: Session, dataset_id: int, query: CustomerFeatureQuery, customer_ids: Sequence[int]
):
    if not customer_ids:
        return []
    return session.execute(feature_statement(dataset_id, query, customer_ids)).mappings().all()
