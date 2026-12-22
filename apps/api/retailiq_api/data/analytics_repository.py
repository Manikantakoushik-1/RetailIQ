"""Parameterized, line-backed order aggregation queries for PostgreSQL."""

from collections.abc import Sequence
from datetime import UTC, datetime, time
from decimal import Decimal

from sqlalchemy import Date, Numeric, and_, case, cast, func, literal, select
from sqlalchemy.orm import Session

from .analytics_contracts import AnalyticsQuery, BreakdownQuery, SeriesQuery
from .models import Order, OrderItem, Product


def order_scope(dataset_id: int, query: AnalyticsQuery):
    """Shared order event-time and country predicates for analytics and customer features."""
    predicates = [
        Order.dataset_id == dataset_id,
        Order.ordered_at >= datetime.combine(query.start, time.min, UTC),
        Order.ordered_at < datetime.combine(query.end, time.min, UTC),
    ]
    if query.country is not None:
        predicates.append(Order.country == query.country)
    return predicates


def order_facts(
    dataset_id: int,
    query: AnalyticsQuery,
    *,
    by_product: bool = False,
    customer_ids: Sequence[int] | None = None,
):
    # Exactly one row per order (or order/product for product reporting). Inner
    # join excludes empty orders, and both keys enforce dataset isolation.
    dimensions = [
        Order.id.label("order_id"),
        Order.kind,
        Order.ordered_at,
        Order.country,
        Order.customer_id,
    ]
    if by_product:
        dimensions.append(OrderItem.product_id)
    statement = (
        select(
            *dimensions,
            func.count(OrderItem.id).label("line_items"),
            func.sum(cast(OrderItem.quantity, Numeric)).label("units"),
            func.sum(OrderItem.quantity * OrderItem.unit_price).label("amount"),
        )
        .select_from(Order)
        .join(
            OrderItem,
            and_(OrderItem.dataset_id == Order.dataset_id, OrderItem.order_id == Order.id),
        )
        .where(
            *order_scope(dataset_id, query),
            OrderItem.dataset_id == dataset_id,
        )
        .group_by(*dimensions)
    )
    if customer_ids is not None:
        statement = statement.where(Order.customer_id.in_(customer_ids))
    return statement.subquery("order_facts")


def metric_columns(facts):
    """SQL computes signed totals at PostgreSQL numeric precision (not float)."""
    col = facts.c
    sale = col.kind == "sale"
    returned = col.kind == "return"
    zero = literal(Decimal("0.0000"))
    columns = [
        func.coalesce(func.sum(col.amount).filter(sale), zero).label("gross_sales"),
        func.coalesce(func.sum(col.amount).filter(returned), zero).label("return_amount"),
        func.coalesce(func.sum(case((returned, -col.amount), else_=col.amount)), zero).label(
            "net_revenue"
        ),
        func.count().filter(sale).label("sale_orders"),
        func.count().filter(returned).label("return_orders"),
        func.count().label("transactions"),
        func.coalesce(func.sum(col.line_items), 0).label("line_items"),
        func.coalesce(func.sum(col.units).filter(sale), 0).label("units_sold"),
        func.coalesce(func.sum(col.units).filter(returned), 0).label("units_returned"),
        func.coalesce(func.sum(case((returned, -col.units), else_=col.units)), 0).label(
            "net_units"
        ),
    ]
    return {column.key: column for column in columns}


def summary_statement(dataset_id: int, query: AnalyticsQuery):
    facts = order_facts(dataset_id, query)
    return select(*metric_columns(facts).values()).select_from(facts)


def summary(session: Session, dataset_id: int, query: AnalyticsQuery):
    return session.execute(summary_statement(dataset_id, query)).mappings().one()


def series_statement(
    dataset_id: int, query: SeriesQuery, *, customer_ids: Sequence[int] | None = None
):
    facts = order_facts(dataset_id, query, customer_ids=customer_ids)
    # date_trunc on TIMESTAMP WITHOUT TIME ZONE, explicitly converted to UTC.
    # This is independent of the PostgreSQL session/server time zone.
    bucket = cast(
        func.date_trunc(query.granularity, func.timezone("UTC", facts.c.ordered_at)), Date
    )
    return (
        select(bucket.label("bucket_start"), *metric_columns(facts).values())
        .select_from(facts)
        .group_by(bucket)
        .order_by(bucket)
    )


def series(
    session: Session,
    dataset_id: int,
    query: SeriesQuery,
    *,
    customer_ids: Sequence[int] | None = None,
):
    return (
        session.execute(series_statement(dataset_id, query, customer_ids=customer_ids))
        .mappings()
        .all()
    )


def countries(session: Session, dataset_id: int, query: BreakdownQuery):
    facts = order_facts(dataset_id, query)
    metrics = metric_columns(facts)
    statement = (
        select(facts.c.country, *metrics.values())
        .select_from(facts)
        .group_by(facts.c.country)
        .order_by(metrics["net_revenue"].desc(), facts.c.country.asc().nulls_last())
        .limit(query.limit + 1)
    )
    return session.execute(statement).mappings().all()


def products(
    session: Session,
    dataset_id: int,
    query: BreakdownQuery,
    *,
    customer_ids: Sequence[int] | None = None,
):
    facts = order_facts(dataset_id, query, by_product=True, customer_ids=customer_ids)
    metrics = metric_columns(facts)
    # Aggregate and rank product IDs first, then join the bounded result to metadata.
    ranked = (
        select(facts.c.product_id, *metrics.values())
        .select_from(facts)
        .group_by(facts.c.product_id)
        .order_by(metrics["net_revenue"].desc(), facts.c.product_id.asc())
        .limit(query.limit + 1)
        .subquery("ranked_products")
    )
    statement = (
        select(Product.external_id, Product.name, Product.category, *ranked.c)
        .select_from(ranked)
        .join(Product, and_(Product.dataset_id == dataset_id, Product.id == ranked.c.product_id))
        .order_by(ranked.c.net_revenue.desc(), ranked.c.product_id.asc())
    )
    return session.execute(statement).mappings().all()


def customers(session: Session, dataset_id: int, query: AnalyticsQuery):
    facts = order_facts(dataset_id, query)
    # Anonymous sale orders are one NULL group, never counted as a customer.
    counts = (
        select(facts.c.customer_id, func.count().label("sale_orders"))
        .where(facts.c.kind == "sale")
        .group_by(facts.c.customer_id)
        .subquery("customer_sales")
    )
    identified = counts.c.customer_id.is_not(None)
    statement = select(
        func.count().filter(identified).label("identified_sale_customers"),
        func.count().filter(identified, counts.c.sale_orders >= 2).label("repeat_sale_customers"),
        func.coalesce(func.sum(counts.c.sale_orders).filter(identified), 0).label(
            "sale_orders_with_customer"
        ),
        func.coalesce(func.sum(counts.c.sale_orders).filter(~identified), 0).label(
            "anonymous_sale_orders"
        ),
    )
    return session.execute(statement).mappings().one()
