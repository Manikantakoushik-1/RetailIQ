"""Read-only event-time customer features. No scoring or predictive labels."""

from . import customer_repository as repository
from .analytics_service import metrics, quotient, scope
from .customer_contracts import (
    FEATURE_VERSION,
    CustomerFeature,
    CustomerFeatureDetail,
    CustomerFeaturePage,
    CustomerFeaturePageQuery,
    CustomerFeatureQuery,
    RFMFeatures,
)
from .read_cursor import Position, decode_cursor, encode_cursor, scope_digest
from .read_service import ReadService, require_dataset


def feature(row, query: CustomerFeatureQuery):
    values = metrics(row)
    return CustomerFeature(
        customer_id=str(row["customer_id"]),
        first_sale_date=row["first_sale_date"],
        last_sale_date=row["last_sale_date"],
        rfm=RFMFeatures(
            recency_days=(query.end - row["last_sale_date"]).days,
            frequency=values.sale_orders,
            monetary=values.net_revenue,
        ),
        metrics=values,
        average_sale_order_value=quotient(values.gross_sales, values.sale_orders),
    )


class CustomerFeatureService:
    def __init__(self, reader: ReadService):
        self.reader = reader

    def page(self, slug: str, query: CustomerFeaturePageQuery):
        filters = query.model_dump(mode="json", exclude={"limit", "cursor"})
        cursor_scope = scope_digest(FEATURE_VERSION, slug, filters)
        after = decode_cursor(query.cursor, cursor_scope)
        with self.reader.snapshot() as session:
            dataset = require_dataset(session, slug)
            ids = repository.eligible_customers(session, dataset.id, query, after)
            visible = ids[: query.limit]
            rows = repository.features(session, dataset.id, query, visible)
            cursor = (
                encode_cursor(cursor_scope, Position(visible[-1]))
                if len(ids) > query.limit
                else None
            )
            return CustomerFeaturePage(
                **scope(dataset, query),
                limit=query.limit,
                items=[feature(row, query) for row in rows],
                next_cursor=cursor,
            )

    def detail(self, slug: str, customer_id: int, query: CustomerFeatureQuery):
        with self.reader.snapshot() as session:
            dataset = require_dataset(session, slug)
            rows = repository.features(session, dataset.id, query, [customer_id])
            if not rows:
                return None
            return CustomerFeatureDetail(**scope(dataset, query), customer=feature(rows[0], query))
