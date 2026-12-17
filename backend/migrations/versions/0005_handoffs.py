"""Keep each inter-workshop batch transfer and its count history."""

import sqlalchemy as sa
from alembic import op

revision = "0005_handoffs"
down_revision = "0004_areas"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "handoffs",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("workshop_id", sa.String(96), sa.ForeignKey("workshops.id"), nullable=False),
        sa.Column("batch_id", sa.String(32), sa.ForeignKey("batches.id"), nullable=False),
        sa.Column("source_id", sa.String(32), sa.ForeignKey("tasks.id"), nullable=False, unique=True),
        sa.Column("target_id", sa.String(32), sa.ForeignKey("tasks.id"), nullable=False, unique=True),
        sa.Column("source_area_id", sa.String(32), sa.ForeignKey("workshop_areas.id"), nullable=False),
        sa.Column("target_area_id", sa.String(32), sa.ForeignKey("workshop_areas.id"), nullable=False),
        sa.Column("mode", sa.String(12), nullable=False),
        sa.Column("state", sa.String(16), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("received", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.BigInteger(), nullable=False),
        sa.Column("events", sa.JSON(), nullable=False),
        sa.CheckConstraint("quantity > 0 AND (received IS NULL OR received >= 0)", name="handoff_quantity"),
        sa.CheckConstraint("source_area_id <> target_area_id", name="handoff_distinct_areas"),
        sa.CheckConstraint("mode IN ('simple','strict')", name="handoff_mode"),
        sa.CheckConstraint("state IN ('pending','transit','discrepancy','received')", name="handoff_state"),
        sa.CheckConstraint(
            "state <> 'received' OR (received IS NOT NULL AND received=quantity)", name="handoff_balanced"
        ),
    )
    op.create_index("ix_handoffs_workshop_id", "handoffs", ["workshop_id"])


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT COUNT(*) FROM handoffs")):
        raise RuntimeError("Restore a pre-upgrade backup to retain the inter-workshop ledger.")
    op.drop_table("handoffs")
