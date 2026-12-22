"""Snapshot-consistent RFM scoring and segment distribution."""

from decimal import Decimal

from . import analytics_repository as analytics_repository
from . import segment_repository as repository
from .analytics_contracts import BreakdownQuery, ProductPoint, SeriesPoint, SeriesQuery
from .analytics_service import buckets, metrics, scope
from .customer_contracts import CustomerFeatureQuery
from .customer_service import feature
from .read_cursor import Position, decode_cursor, encode_cursor, scope_digest
from .read_service import ReadService, require_dataset
from .segment_contracts import (
    SCORING_VERSION,
    CustomerProfile,
    RFMScore,
    ScoredCustomer,
    Segment,
    SegmentBucket,
    SegmentDetail,
    SegmentPage,
    SegmentPageQuery,
    SegmentSummary,
)


def scored_customer(row, query: CustomerFeatureQuery):
    r, f, m = (row[key] for key in ("recency_score", "frequency_score", "monetary_score"))
    return ScoredCustomer(
        **feature(row, query).model_dump(),
        scores=RFMScore(recency=r, frequency=f, monetary=m, total=r + f + m, code=f"{r}{f}{m}"),
        segment=row["segment"],
        cohort_size=row["cohort_size"],
    )


class SegmentationService:
    def __init__(self, reader: ReadService):
        self.reader = reader

    def page(self, slug: str, query: SegmentPageQuery):
        filters = query.model_dump(mode="json", exclude={"limit", "cursor"})
        cursor_scope = scope_digest(SCORING_VERSION, slug, filters)
        after = decode_cursor(query.cursor, cursor_scope)
        with self.reader.snapshot() as session:
            dataset = require_dataset(session, slug)
            rows = repository.page(session, dataset.id, query, after)
            items = [scored_customer(row, query) for row in rows[: query.limit]]
            cursor = (
                encode_cursor(cursor_scope, Position(int(items[-1].customer_id)))
                if len(rows) > query.limit
                else None
            )
            return SegmentPage(
                **scope(dataset, query),
                segment=query.segment,
                limit=query.limit,
                items=items,
                next_cursor=cursor,
            )

    def detail(self, slug: str, customer_id: int, query: CustomerFeatureQuery):
        with self.reader.snapshot() as session:
            dataset = require_dataset(session, slug)
            row = repository.detail(session, dataset.id, customer_id, query)
            if row is None:
                return None
            return SegmentDetail(**scope(dataset, query), customer=scored_customer(row, query))

    def summary(self, slug: str, query: CustomerFeatureQuery):
        with self.reader.snapshot() as session:
            dataset = require_dataset(session, slug)
            rows = repository.summary(session, dataset.id, query)
            by_segment = {row["segment"]: row for row in rows}
            buckets = []
            for segment in Segment:
                row = by_segment.get(segment.value)
                buckets.append(
                    SegmentBucket(
                        segment=segment,
                        customer_count=row["customer_count"] if row else 0,
                        sale_orders=row["sale_orders"] if row else 0,
                        net_revenue=row["net_revenue"] if row else Decimal("0.0000"),
                    )
                )
            total = rows[0] if rows else None
            return SegmentSummary(
                **scope(dataset, query),
                cohort_size=total["cohort_size"] if total else 0,
                sale_orders=total["total_sale_orders"] if total else 0,
                net_revenue=total["total_net_revenue"] if total else Decimal("0.0000"),
                segments=buckets,
            )

    def profile(self, slug: str, customer_id: int, query: CustomerFeatureQuery):
        with self.reader.snapshot() as session:
            dataset = require_dataset(session, slug)
            row = repository.detail(session, dataset.id, customer_id, query)
            if row is None:
                return None
            # Only the detail score needs the full cohort; all behavioral aggregations
            # restrict to this customer before grouping. Same repeatable-read snapshot.
            series_query = SeriesQuery(**query.model_dump(), granularity="day")
            product_query = BreakdownQuery(**query.model_dump(), limit=10)
            daily = analytics_repository.series(
                session, dataset.id, series_query, customer_ids=[customer_id]
            )
            grouped = {point["bucket_start"]: point for point in daily}
            products = analytics_repository.products(
                session, dataset.id, product_query, customer_ids=[customer_id]
            )
            return CustomerProfile(
                **scope(dataset, query),
                customer=scored_customer(row, query),
                activity=[
                    SeriesPoint(bucket_start=day, metrics=metrics(grouped.get(day)))
                    for day in buckets(query.start, query.end, "day")
                ],
                products=[
                    ProductPoint(
                        product_id=product["external_id"],
                        name=product["name"],
                        category=product["category"],
                        metrics=metrics(product),
                    )
                    for product in products[:10]
                ],
                products_truncated=len(products) > 10,
            )
