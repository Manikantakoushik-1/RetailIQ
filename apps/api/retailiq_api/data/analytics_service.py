"""Read-only analytics orchestration and explicit decimal-safe response mapping."""

from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal, localcontext

from . import analytics_repository as repository
from .analytics_contracts import (
    AnalyticsQuery,
    BreakdownQuery,
    CountryPoint,
    CountryView,
    CustomerView,
    Granularity,
    Metrics,
    ProductPoint,
    ProductView,
    SeriesPoint,
    SeriesQuery,
    SeriesView,
    SummaryView,
)
from .read_service import ReadService, require_dataset

ZERO = Decimal("0.0000")


def quotient(numerator: Decimal | int, denominator: int) -> Decimal | None:
    if not denominator:
        return None
    value = Decimal(numerator)
    # SQL NUMERIC sums may exceed Python Decimal's default 28-digit context.
    # Give division/rounding enough digits even near a half-way boundary.
    with localcontext() as ctx:
        ctx.prec = max(50, len(value.as_tuple().digits) + len(str(denominator)) + 12)
        return (value / Decimal(denominator)).quantize(ZERO, rounding=ROUND_HALF_UP)


def money(value) -> Decimal:
    # SUM of NUMERIC(18,4)*integer remains exact; preserve four-place zero.
    return Decimal(value) if value else ZERO


def metrics(row=None) -> Metrics:
    if row is None:
        row = {}
    return Metrics(
        gross_sales=money(row.get("gross_sales")),
        return_amount=money(row.get("return_amount")),
        net_revenue=money(row.get("net_revenue")),
        sale_orders=int(row.get("sale_orders", 0)),
        return_orders=int(row.get("return_orders", 0)),
        transactions=int(row.get("transactions", 0)),
        line_items=int(row.get("line_items", 0)),
        units_sold=str(int(row.get("units_sold", 0))),
        units_returned=str(int(row.get("units_returned", 0))),
        net_units=str(int(row.get("net_units", 0))),
    )


def buckets(start: date, end: date, granularity: Granularity):
    if granularity == "week":
        current = start - timedelta(days=start.weekday())
    elif granularity == "month":
        current = start.replace(day=1)
    else:
        current = start
    while current < end:
        yield current
        if granularity == "day":
            current += timedelta(days=1)
        elif granularity == "week":
            current += timedelta(days=7)
        elif current.month == 12:
            current = date(current.year + 1, 1, 1)
        else:
            current = date(current.year, current.month + 1, 1)


def scope(dataset, query: AnalyticsQuery):
    return {
        "dataset_slug": dataset.slug,
        "currency": dataset.currency,
        "start": query.start,
        "end": query.end,
        "country": query.country,
    }


class AnalyticsService:
    def __init__(self, reader: ReadService):
        self.reader = reader

    def summary(self, slug: str, query: AnalyticsQuery) -> SummaryView:
        with self.reader.snapshot() as session:
            dataset = require_dataset(session, slug)
            values = metrics(repository.summary(session, dataset.id, query))
            return SummaryView(
                **scope(dataset, query),
                metrics=values,
                average_sale_order_value=quotient(values.gross_sales, values.sale_orders),
            )

    def series(self, slug: str, query: SeriesQuery) -> SeriesView:
        with self.reader.snapshot() as session:
            dataset = require_dataset(session, slug)
            rows = repository.series(session, dataset.id, query)
            grouped = {row["bucket_start"]: row for row in rows}
            return SeriesView(
                **scope(dataset, query),
                granularity=query.granularity,
                points=[
                    SeriesPoint(bucket_start=day, metrics=metrics(grouped.get(day)))
                    for day in buckets(query.start, query.end, query.granularity)
                ],
            )

    def countries(self, slug: str, query: BreakdownQuery) -> CountryView:
        with self.reader.snapshot() as session:
            dataset = require_dataset(session, slug)
            rows = repository.countries(session, dataset.id, query)
            return CountryView(
                **scope(dataset, query),
                limit=query.limit,
                truncated=len(rows) > query.limit,
                items=[
                    CountryPoint(country=row["country"], metrics=metrics(row))
                    for row in rows[: query.limit]
                ],
            )

    def products(self, slug: str, query: BreakdownQuery) -> ProductView:
        with self.reader.snapshot() as session:
            dataset = require_dataset(session, slug)
            rows = repository.products(session, dataset.id, query)
            return ProductView(
                **scope(dataset, query),
                limit=query.limit,
                truncated=len(rows) > query.limit,
                items=[
                    ProductPoint(
                        product_id=row["external_id"],
                        name=row["name"],
                        category=row["category"],
                        metrics=metrics(row),
                    )
                    for row in rows[: query.limit]
                ],
            )

    def customers(self, slug: str, query: AnalyticsQuery) -> CustomerView:
        with self.reader.snapshot() as session:
            dataset = require_dataset(session, slug)
            row = repository.customers(session, dataset.id, query)
            identified = int(row["identified_sale_customers"])
            repeat = int(row["repeat_sale_customers"])
            return CustomerView(
                **scope(dataset, query),
                identified_sale_customers=identified,
                repeat_sale_customers=repeat,
                sale_orders_with_customer=int(row["sale_orders_with_customer"]),
                anonymous_sale_orders=int(row["anonymous_sale_orders"]),
                repeat_customer_rate=quotient(repeat, identified),
            )
