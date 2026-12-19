"""Database-only read queries. Dataset predicates are mandatory on scoped records."""

from sqlalchemy import func, select, tuple_
from sqlalchemy.orm import Session

from .models import Dataset, ImportBatch, Order, OrderItem
from .read_contracts import OrderQuery, PageQuery
from .read_cursor import Position


def dataset_page(session: Session, query: PageQuery, after: Position | None):
    statement = select(Dataset).order_by(Dataset.id).limit(query.limit + 1)
    if after is not None:
        statement = statement.where(Dataset.id > after.id)
    return session.scalars(statement).all()


def dataset_by_slug(session: Session, slug: str):
    return session.scalar(select(Dataset).where(Dataset.slug == slug))


def order_page_statement(dataset_id: int, query: OrderQuery, after: Position | None):
    statement = select(Order).where(Order.dataset_id == dataset_id)
    if query.kind is not None:
        statement = statement.where(Order.kind == query.kind)
    if query.country is not None:
        statement = statement.where(Order.country == query.country)
    if query.start is not None:
        statement = statement.where(Order.ordered_at >= query.start)
    if query.end is not None:
        statement = statement.where(Order.ordered_at < query.end)
    # Compare the same indexed tuple used for ordering, including a unique tie-breaker.
    key = tuple_(Order.ordered_at, Order.id)
    if query.sort == "newest":
        if after is not None:
            statement = statement.where(key < (after.ordered_at, after.id))
        statement = statement.order_by(Order.ordered_at.desc(), Order.id.desc())
    else:
        if after is not None:
            statement = statement.where(key > (after.ordered_at, after.id))
        statement = statement.order_by(Order.ordered_at, Order.id)
    return statement.limit(query.limit + 1)


def order_page(session: Session, dataset_id: int, query: OrderQuery, after: Position | None):
    return session.scalars(order_page_statement(dataset_id, query, after)).all()


def order_totals(session: Session, dataset_id: int, order_ids: list[int]):
    if not order_ids:
        return {}
    # One grouped query for the visible page, not one per order and not a full dataset rollup.
    statement = (
        select(
            OrderItem.order_id,
            func.count(OrderItem.id),
            func.sum(OrderItem.quantity),
            func.sum(OrderItem.quantity * OrderItem.unit_price),
        )
        .where(OrderItem.dataset_id == dataset_id, OrderItem.order_id.in_(order_ids))
        .group_by(OrderItem.order_id)
    )
    return {
        order_id: (count, quantity, amount)
        for order_id, count, quantity, amount in session.execute(statement)
    }


def batch_page(session: Session, dataset_id: int, query: PageQuery, after: Position | None):
    statement = (
        select(ImportBatch)
        .where(ImportBatch.dataset_id == dataset_id)
        .order_by(ImportBatch.id.desc())
        .limit(query.limit + 1)
    )
    if after is not None:
        statement = statement.where(ImportBatch.id < after.id)
    return session.scalars(statement).all()
