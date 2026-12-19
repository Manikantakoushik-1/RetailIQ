"""Read-only transaction boundaries, pagination and explicit response mapping."""

from contextlib import contextmanager
from datetime import UTC
from decimal import Decimal

from sqlalchemy import text

from . import read_repository as repository
from .database import Database
from .read_contracts import BatchView, DatasetView, OrderQuery, Page, PageQuery, TransactionView
from .read_cursor import Position, decode_cursor, encode_cursor, scope_digest


class DatasetNotFound(LookupError):
    pass


def dataset_view(dataset):
    return DatasetView(
        id=str(dataset.id),
        slug=dataset.slug,
        name=dataset.name,
        currency=dataset.currency,
        source_timezone=dataset.source_timezone,
        created_at=dataset.created_at.astimezone(UTC),
    )


def batch_view(batch):
    # Deliberately exclude original filenames and raw file digests.
    return BatchView(
        id=str(batch.id),
        status=batch.status,
        row_count=batch.row_count,
        accepted_rows=batch.accepted_rows,
        rejected_rows=batch.rejected_rows,
        duplicate_rows=batch.duplicate_rows,
        created_at=batch.created_at.astimezone(UTC),
        completed_at=batch.completed_at.astimezone(UTC) if batch.completed_at is not None else None,
    )


def cursor_for(rows, limit, scope, *, timed=False):
    if len(rows) <= limit:
        return None
    last = rows[limit - 1]
    return encode_cursor(scope, Position(last.id, last.ordered_at if timed else None))


def require_dataset(session, slug):
    dataset = repository.dataset_by_slug(session, slug)
    if dataset is None:
        raise DatasetNotFound
    return dataset


class ReadService:
    def __init__(self, database: Database):
        self.database = database

    @contextmanager
    def snapshot(self):
        # Page metadata and aggregates are from the same PostgreSQL transaction snapshot.
        # Read-only prevents accidental persistence through this service.
        with self.database.session() as session, session.begin():
            session.execute(text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"))
            yield session

    def datasets(self, query: PageQuery):
        scope = scope_digest("datasets")
        after = decode_cursor(query.cursor, scope)
        with self.snapshot() as session:
            rows = repository.dataset_page(session, query, after)
            return Page[DatasetView](
                items=[dataset_view(row) for row in rows[: query.limit]],
                next_cursor=cursor_for(rows, query.limit, scope),
            )

    def dataset(self, slug: str):
        with self.snapshot() as session:
            return dataset_view(require_dataset(session, slug))

    def transactions(self, slug: str, query: OrderQuery):
        filters = query.model_dump(mode="json", exclude={"limit", "cursor"})
        scope = scope_digest("transactions", slug, filters)
        after = decode_cursor(query.cursor, scope, timed=True)
        with self.snapshot() as session:
            dataset = require_dataset(session, slug)
            orders = repository.order_page(session, dataset.id, query, after)
            page = orders[: query.limit]
            amounts = repository.order_totals(session, dataset.id, [order.id for order in page])
            views = []
            for order in page:
                count, quantity, gross = amounts.get(order.id, (0, 0, Decimal("0.0000")))
                net = gross.copy_negate() if order.kind == "return" and gross else gross
                views.append(
                    TransactionView(
                        id=str(order.id),
                        order_id=order.external_id,
                        ordered_at=order.ordered_at.astimezone(UTC),
                        kind=order.kind,
                        country=order.country,
                        anonymous=order.customer_id is None,
                        item_count=count,
                        total_quantity=str(quantity),
                        gross_amount=gross,
                        net_amount=net,
                        currency=dataset.currency,
                    )
                )
            return Page[TransactionView](
                items=views, next_cursor=cursor_for(orders, query.limit, scope, timed=True)
            )

    def batches(self, slug: str, query: PageQuery):
        scope = scope_digest("import-batches", slug)
        after = decode_cursor(query.cursor, scope)
        with self.snapshot() as session:
            dataset = require_dataset(session, slug)
            rows = repository.batch_page(session, dataset.id, query, after)
            return Page[BatchView](
                items=[batch_view(row) for row in rows[: query.limit]],
                next_cursor=cursor_for(rows, query.limit, scope),
            )
