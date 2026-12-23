"""Add stable source line identity without rewriting legacy transaction rows."""

import sqlalchemy as sa

from alembic import op

revision = "0002_ingestion_identity"
down_revision = "0001_data_foundation"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("order_items", sa.Column("source_line_id", sa.String(100), nullable=True))
    op.add_column("order_items", sa.Column("source_row_sha256", sa.String(64), nullable=True))
    op.create_unique_constraint(
        "uq_order_items_dataset_source_line", "order_items", ["dataset_id", "source_line_id"]
    )
    op.create_check_constraint(
        op.f("ck_order_items_source_identity"),
        "order_items",
        "(source_line_id IS NULL AND source_row_sha256 IS NULL) OR "
        "(source_line_id IS NOT NULL AND length(btrim(source_line_id)) > 0 "
        "AND source_row_sha256 IS NOT NULL AND source_row_sha256 ~ '^[0-9a-f]{64}$')",
    )


def downgrade() -> None:
    # Downgrade only after backup: dropping these columns removes replay protection.
    op.drop_constraint(op.f("ck_order_items_source_identity"), "order_items", type_="check")
    op.drop_constraint("uq_order_items_dataset_source_line", "order_items", type_="unique")
    op.drop_column("order_items", "source_row_sha256")
    op.drop_column("order_items", "source_line_id")
