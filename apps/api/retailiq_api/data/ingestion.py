"""Atomic, dataset-scoped import service. Call only from a trusted worker/CLI."""

from dataclasses import dataclass

from sqlalchemy import func, insert, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert

from .database import Database
from .ingestion_csv import DatasetSpec, ParsedFile, clean, fail
from .models import Customer, Dataset, ImportBatch, Order, OrderItem, Product

CHUNK_SIZE = 500


@dataclass(frozen=True)
class ImportReport:
    status: str
    batch_id: int
    dataset_id: int
    content_sha256: str
    row_count: int
    accepted_rows: int
    rejected_rows: int
    duplicate_rows: int
    inserted_rows: int
    replayed: bool


def chunks(values):
    values = list(values)
    for start in range(0, len(values), CHUNK_SIZE):
        yield values[start : start + CHUNK_SIZE]


def lookup(session, model, dataset_id, ids):
    found = {}
    for batch in chunks(ids):
        for obj in session.scalars(
            select(model).where(model.dataset_id == dataset_id, model.external_id.in_(batch))
        ):
            found[obj.external_id] = obj
    return found


def insert_ids(session, model, values):
    found = {}
    for batch in chunks(values):
        for key, identity in session.execute(
            insert(model).returning(model.external_id, model.id), batch
        ):
            found[key] = identity
    return found


def report(batch, replayed):
    return ImportReport(
        batch.status,
        batch.id,
        batch.dataset_id,
        batch.content_sha256,
        batch.row_count,
        batch.accepted_rows,
        batch.rejected_rows,
        batch.duplicate_rows,
        0 if replayed else batch.accepted_rows,
        replayed,
    )


def get_dataset(session, spec):
    # Unique slug handles concurrent first imports. The row lock serializes writes per dataset,
    # while different datasets may import independently. All metadata is immutable.
    session.execute(
        pg_insert(Dataset)
        .values(
            slug=spec.slug,
            name=spec.name,
            currency=spec.currency,
            source_timezone=spec.source_timezone,
        )
        .on_conflict_do_nothing(index_elements=[Dataset.slug])
    )
    dataset = session.scalar(select(Dataset).where(Dataset.slug == spec.slug).with_for_update())
    if (dataset.name, dataset.currency, dataset.source_timezone) != (
        spec.name,
        spec.currency,
        spec.source_timezone,
    ):
        fail("DATASET_METADATA_CONFLICT")
    return dataset.id


def select_new_rows(session, dataset_id, parsed):
    known = {}
    for batch in chunks(row.line_id for row in parsed.rows):
        known.update(
            session.execute(
                select(OrderItem.source_line_id, OrderItem.source_row_sha256).where(
                    OrderItem.dataset_id == dataset_id, OrderItem.source_line_id.in_(batch)
                )
            ).all()
        )
    new = []
    for row in parsed.rows:
        if row.line_id in known:
            if known[row.line_id] != row.digest:
                fail("LINE_ID_CONFLICT", row.number, "line_id")
        else:
            new.append(row)
    return new


def persist_rows(session, dataset_id, batch_id, rows):
    customers = {row.customer_id for row in rows if row.customer_id is not None}
    products = {row.product_id: row for row in rows}
    orders = {row.order_id: row for row in rows}
    customer_ids = {
        key: obj.id for key, obj in lookup(session, Customer, dataset_id, customers).items()
    }
    customer_ids.update(
        insert_ids(
            session,
            Customer,
            [
                {"dataset_id": dataset_id, "external_id": key}
                for key in sorted(customers - customer_ids.keys())
            ],
        )
    )

    existing_products = lookup(session, Product, dataset_id, products)
    for key, obj in existing_products.items():
        if (obj.name, obj.category) != products[key].product_signature:
            fail("PRODUCT_CONFLICT", products[key].number, "product_id")
    product_ids = {key: obj.id for key, obj in existing_products.items()}
    product_ids.update(
        insert_ids(
            session,
            Product,
            [
                {
                    "dataset_id": dataset_id,
                    "external_id": key,
                    "name": row.product_name,
                    "category": row.category,
                }
                for key, row in products.items()
                if key not in existing_products
            ],
        )
    )

    existing_orders = lookup(session, Order, dataset_id, orders)
    for key, obj in existing_orders.items():
        row = orders[key]
        if (obj.customer_id, obj.ordered_at, obj.kind, obj.country) != (
            customer_ids.get(row.customer_id),
            row.ordered_at,
            row.kind,
            row.country,
        ):
            fail("ORDER_CONFLICT", row.number, "order_id")
    order_ids = {key: obj.id for key, obj in existing_orders.items()}
    order_ids.update(
        insert_ids(
            session,
            Order,
            [
                {
                    "dataset_id": dataset_id,
                    "external_id": key,
                    "customer_id": customer_ids.get(row.customer_id),
                    "ordered_at": row.ordered_at,
                    "kind": row.kind,
                    "country": row.country,
                }
                for key, row in orders.items()
                if key not in existing_orders
            ],
        )
    )

    for batch in chunks(rows):
        session.execute(
            insert(OrderItem),
            [
                {
                    "dataset_id": dataset_id,
                    "order_id": order_ids[row.order_id],
                    "product_id": product_ids[row.product_id],
                    "import_batch_id": batch_id,
                    "source_row_number": row.number,
                    "source_line_id": row.line_id,
                    "source_row_sha256": row.digest,
                    "quantity": row.quantity,
                    "unit_price": row.unit_price,
                }
                for row in batch
            ],
        )


def import_file(database: Database, spec: DatasetSpec, parsed: ParsedFile, filename: str):
    # No paths, credentials, or raw row values are returned. Service accepts parser output only.
    if clean(filename, 255, "filename", None) != filename or "/" in filename or "\\" in filename:
        fail("INVALID_FILENAME")
    with database.session() as session, session.begin():
        dataset_id = get_dataset(session, spec)
        existing = session.scalar(
            select(ImportBatch).where(
                ImportBatch.dataset_id == dataset_id, ImportBatch.content_sha256 == parsed.digest
            )
        )
        if existing is not None:
            if existing.status != "succeeded":
                fail("BATCH_NOT_REPLAYABLE")
            return report(existing, True)
        # No source id exists for pre-2.2 lines. Refuse ambiguous overlapping imports.
        if (
            session.scalar(
                select(OrderItem.id)
                .where(OrderItem.dataset_id == dataset_id, OrderItem.source_line_id.is_(None))
                .limit(1)
            )
            is not None
        ):
            fail("LEGACY_ROWS_REQUIRE_RECONCILIATION")

        new_rows = select_new_rows(session, dataset_id, parsed)
        batch = ImportBatch(
            dataset_id=dataset_id,
            source_filename=filename,
            content_sha256=parsed.digest,
            status="processing",
        )
        session.add(batch)
        session.flush()
        persist_rows(session, dataset_id, batch.id, new_rows)
        # The single transaction commits dimensions, facts and the successful batch together.
        # now() is transaction start in PostgreSQL, so use the server wall clock.
        session.execute(
            update(ImportBatch)
            .where(ImportBatch.id == batch.id)
            .values(
                status="succeeded",
                row_count=parsed.row_count,
                accepted_rows=len(new_rows),
                rejected_rows=0,
                duplicate_rows=parsed.row_count - len(new_rows),
                completed_at=func.clock_timestamp(),
            )
        )
        session.refresh(batch)
        return report(batch, False)
