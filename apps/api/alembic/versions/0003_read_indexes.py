"""Add a composite index for country-filtered transaction seeks."""

from alembic import op

revision = "0003_read_indexes"
down_revision = "0002_ingestion_identity"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index(
        "ix_orders_dataset_country_date_id", "orders", ["dataset_id", "country", "ordered_at", "id"]
    )


def downgrade() -> None:
    op.drop_index("ix_orders_dataset_country_date_id", table_name="orders")
