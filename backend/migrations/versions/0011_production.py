"""Add production corrections without rewriting earlier orders or traces."""

import sqlalchemy as sa
from alembic import op

revision = "0011_production"
down_revision = "0010_product_catalog"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("file_revisions", sa.Column("thumbnail", sa.Text()))
    op.add_column("sales_orders", sa.Column("cancel_reason", sa.String(120)))
    op.add_column("sales_orders", sa.Column("adjustments", sa.JSON()))
    op.add_column("batches", sa.Column("withdrawn", sa.String(120)))
    op.add_column("batches", sa.Column("origin_id", sa.String(32)))
    op.add_column("batches", sa.Column("purpose", sa.String(16)))
    op.add_column("batches", sa.Column("first_article", sa.String(16)))
    for name in ("scrapped", "diverted"):
        op.add_column("batches", sa.Column(name, sa.Integer(), server_default="0", nullable=False))
    op.add_column("delivery_notes", sa.Column("adjustments", sa.JSON()))
    op.add_column("asset_usage", sa.Column("returned", sa.Integer(), server_default="0", nullable=False))
    op.create_index("ix_batches_origin_id", "batches", ["origin_id"])
    op.create_index("ix_order_calendar", "sales_orders", ["workshop_id", "due", "number"])
    op.create_index("ix_task_station_state", "tasks", ["workshop_id", "station_id", "state"])
    op.create_index("ix_production_task_revision", "production_records", ["task_id", "revision"])
    op.create_table(
        "stock_moves",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("workshop_id", sa.String(96), sa.ForeignKey("workshops.id"), nullable=False),
        sa.Column("asset_id", sa.String(32), sa.ForeignKey("assets.id"), nullable=False),
        sa.Column("usage_id", sa.String(32), sa.ForeignKey("asset_usage.id")),
        sa.Column("action", sa.String(24), nullable=False),
        sa.Column("delta", sa.Integer(), nullable=False),
        sa.Column("balance", sa.Integer(), nullable=False),
        sa.Column("actor", sa.String(120), nullable=False),
        sa.Column("note", sa.String(240), nullable=False),
        sa.Column("revision", sa.BigInteger(), nullable=False),
        sa.Column("recorded_at", sa.BigInteger(), nullable=False),
    )
    op.create_index("ix_stock_moves_workshop_id", "stock_moves", ["workshop_id"])
    op.create_index("ix_stock_moves_asset_id", "stock_moves", ["asset_id"])


def downgrade():
    raise RuntimeError("Restore the verified pre-upgrade backup to keep production history intact.")
