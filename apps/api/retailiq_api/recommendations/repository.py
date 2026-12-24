from datetime import UTC, datetime, time

from sqlalchemy import select

from ..data.models import Order, OrderItem
from .model import MAX_ROWS


def rows(session, dataset_id, start, end, customer=None):
    statement = (
        select(Order.id, Order.customer_id, OrderItem.product_id)
        .join(
            OrderItem, (OrderItem.dataset_id == Order.dataset_id) & (OrderItem.order_id == Order.id)
        )
        .where(
            Order.dataset_id == dataset_id,
            Order.kind == "sale",
            Order.ordered_at >= datetime.combine(start, time.min, UTC),
            Order.ordered_at < datetime.combine(end, time.min, UTC),
        )
        .distinct()
        .order_by(Order.id, Order.customer_id, OrderItem.product_id)
        .limit(MAX_ROWS + 1)
    )
    if customer is not None:
        statement = statement.where(Order.customer_id == customer)
    result = session.execute(statement).all()
    if len(result) > MAX_ROWS:
        raise ValueError("Row budget exceeded")
    return result
