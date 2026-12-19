from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Identity,
    Index,
    Integer,
    MetaData,
    Numeric,
    String,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

NAMING = {
    "ix": "ix_%(table_name)s_%(column_0_name)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING)


class Dataset(Base):
    __tablename__ = "datasets"
    __table_args__ = (
        CheckConstraint("length(btrim(slug)) > 0", name="slug_nonempty"),
        CheckConstraint("length(btrim(name)) > 0", name="name_nonempty"),
        CheckConstraint("currency ~ '^[A-Z]{3}$'", name="currency_format"),
        CheckConstraint("length(btrim(source_timezone)) > 0", name="timezone_nonempty"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    slug: Mapped[str] = mapped_column(String(80), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    currency: Mapped[str] = mapped_column(String(3))
    source_timezone: Mapped[str] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ImportBatch(Base):
    __tablename__ = "import_batches"
    __table_args__ = (
        UniqueConstraint("dataset_id", "id", name="uq_import_batches_dataset_id_id"),
        UniqueConstraint("dataset_id", "content_sha256", name="uq_import_batches_dataset_digest"),
        CheckConstraint("content_sha256 ~ '^[0-9a-f]{64}$'", name="sha256_format"),
        CheckConstraint("length(btrim(source_filename)) > 0", name="filename_nonempty"),
        CheckConstraint("status IN ('pending','processing','succeeded','failed')", name="status"),
        CheckConstraint(
            "row_count >= 0 AND accepted_rows >= 0 AND rejected_rows >= 0 AND duplicate_rows >= 0",
            name="counts_nonnegative",
        ),
        CheckConstraint(
            "row_count = accepted_rows + rejected_rows + duplicate_rows", name="counts_reconcile"
        ),
        CheckConstraint(
            "(status IN ('succeeded','failed')) = (completed_at IS NOT NULL)",
            name="completion_state",
        ),
        CheckConstraint(
            "completed_at IS NULL OR completed_at >= created_at", name="completed_after_start"
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    dataset_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("datasets.id", ondelete="RESTRICT")
    )
    source_filename: Mapped[str] = mapped_column(String(255))
    content_sha256: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(16), server_default=text("'pending'"))
    row_count: Mapped[int] = mapped_column(BigInteger, server_default=text("0"))
    accepted_rows: Mapped[int] = mapped_column(BigInteger, server_default=text("0"))
    rejected_rows: Mapped[int] = mapped_column(BigInteger, server_default=text("0"))
    duplicate_rows: Mapped[int] = mapped_column(BigInteger, server_default=text("0"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Customer(Base):
    __tablename__ = "customers"
    __table_args__ = (
        UniqueConstraint("dataset_id", "id", name="uq_customers_dataset_id_id"),
        UniqueConstraint("dataset_id", "external_id", name="uq_customers_dataset_external_id"),
        CheckConstraint("length(btrim(external_id)) > 0", name="external_id_nonempty"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    dataset_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("datasets.id", ondelete="RESTRICT")
    )
    external_id: Mapped[str] = mapped_column(String(100))
    country: Mapped[str | None] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Product(Base):
    __tablename__ = "products"
    __table_args__ = (
        UniqueConstraint("dataset_id", "id", name="uq_products_dataset_id_id"),
        UniqueConstraint("dataset_id", "external_id", name="uq_products_dataset_external_id"),
        CheckConstraint("length(btrim(external_id)) > 0", name="external_id_nonempty"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    dataset_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("datasets.id", ondelete="RESTRICT")
    )
    external_id: Mapped[str] = mapped_column(String(100))
    name: Mapped[str | None] = mapped_column(String(500))
    category: Mapped[str | None] = mapped_column(String(150))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Order(Base):
    __tablename__ = "orders"
    __table_args__ = (
        UniqueConstraint("dataset_id", "id", name="uq_orders_dataset_id_id"),
        UniqueConstraint("dataset_id", "external_id", name="uq_orders_dataset_external_id"),
        ForeignKeyConstraint(
            ["dataset_id", "customer_id"],
            ["customers.dataset_id", "customers.id"],
            ondelete="RESTRICT",
        ),
        CheckConstraint("length(btrim(external_id)) > 0", name="external_id_nonempty"),
        CheckConstraint("kind IN ('sale','return')", name="kind"),
        Index("ix_orders_dataset_date_id", "dataset_id", "ordered_at", "id"),
        Index("ix_orders_dataset_country_date_id", "dataset_id", "country", "ordered_at", "id"),
        Index(
            "ix_orders_dataset_customer_date_id", "dataset_id", "customer_id", "ordered_at", "id"
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    dataset_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("datasets.id", ondelete="RESTRICT")
    )
    external_id: Mapped[str] = mapped_column(String(100))
    customer_id: Mapped[int | None] = mapped_column(BigInteger)
    ordered_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    kind: Mapped[str] = mapped_column(String(10))
    country: Mapped[str | None] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class OrderItem(Base):
    __tablename__ = "order_items"
    __table_args__ = (
        ForeignKeyConstraint(
            ["dataset_id", "order_id"], ["orders.dataset_id", "orders.id"], ondelete="RESTRICT"
        ),
        ForeignKeyConstraint(
            ["dataset_id", "product_id"],
            ["products.dataset_id", "products.id"],
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["dataset_id", "import_batch_id"],
            ["import_batches.dataset_id", "import_batches.id"],
            ondelete="RESTRICT",
        ),
        UniqueConstraint(
            "dataset_id",
            "import_batch_id",
            "source_row_number",
            name="uq_order_items_batch_source_row",
        ),
        UniqueConstraint("dataset_id", "source_line_id", name="uq_order_items_dataset_source_line"),
        CheckConstraint(
            "(source_line_id IS NULL AND source_row_sha256 IS NULL) OR "
            "(source_line_id IS NOT NULL AND length(btrim(source_line_id)) > 0 "
            "AND source_row_sha256 IS NOT NULL AND source_row_sha256 ~ '^[0-9a-f]{64}$')",
            name="source_identity",
        ),
        CheckConstraint("source_row_number > 0", name="source_row_positive"),
        CheckConstraint("quantity > 0", name="quantity_positive"),
        # PostgreSQL considers numeric NaN greater than finite values; reject it explicitly.
        CheckConstraint(
            "unit_price >= 0 AND unit_price < 100000000000000", name="price_finite_nonnegative"
        ),
        Index("ix_order_items_dataset_order", "dataset_id", "order_id"),
        Index("ix_order_items_dataset_product", "dataset_id", "product_id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, Identity(), primary_key=True)
    dataset_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("datasets.id", ondelete="RESTRICT")
    )
    order_id: Mapped[int] = mapped_column(BigInteger)
    product_id: Mapped[int] = mapped_column(BigInteger)
    import_batch_id: Mapped[int] = mapped_column(BigInteger)
    source_row_number: Mapped[int] = mapped_column(BigInteger)
    source_line_id: Mapped[str | None] = mapped_column(String(100))
    source_row_sha256: Mapped[str | None] = mapped_column(String(64))
    quantity: Mapped[int] = mapped_column(Integer)
    unit_price: Mapped[Decimal] = mapped_column(Numeric(18, 4))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
