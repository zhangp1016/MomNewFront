"""Keep existing work orders intact while adding planning, evidence and model metadata."""

import sqlalchemy as sa
from alembic import op

revision = "0007_workbench"
down_revision = "0006_layouts"
branch_labels = None
depends_on = None


def owned(name, *columns):
    op.create_table(
        name,
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("workshop_id", sa.String(96), sa.ForeignKey("workshops.id"), nullable=False),
        *columns,
    )
    op.create_index(f"ix_{name}_workshop_id", name, ["workshop_id"])


def upgrade():
    for name, size in [
        ("reference", 120),
        ("plan_start", 10),
        ("plan_end", 10),
        ("forecast", 10),
        ("planner", 120),
    ]:
        op.add_column("sales_orders", sa.Column(name, sa.String(size)))
    for name, size in [("part_no", 120), ("derived_from", 32), ("current_drawing", 40)]:
        op.add_column("products", sa.Column(name, sa.String(size)))
    for table, name in [
        ("resource_specs", "consumable"),
        ("resource_models", "preferred"),
        ("process_versions", "requires_sign"),
    ]:
        op.add_column(table, sa.Column(name, sa.Boolean(), nullable=False, server_default="0"))
    op.add_column("resource_models", sa.Column("notes", sa.String(240)))
    op.add_column("batches", sa.Column("technical_hold", sa.String(240)))
    op.add_column("production_records", sa.Column("detail", sa.JSON()))
    owned(
        "order_drafts",
        sa.Column("author_id", sa.String(96), sa.ForeignKey("people.id"), nullable=False),
        sa.Column("saved_at", sa.BigInteger(), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
    )
    owned(
        "drawing_receipts",
        sa.Column("file_id", sa.String(32), sa.ForeignKey("file_revisions.id"), unique=True, nullable=False),
        sa.Column("customer", sa.String(120), nullable=False),
        sa.Column("drawing_no", sa.String(120), nullable=False),
        sa.Column("state", sa.String(24), nullable=False),
        sa.Column("events", sa.JSON(), nullable=False),
    )
    owned(
        "delivery_notes",
        sa.Column("number", sa.String(80), nullable=False),
        sa.Column("line_id", sa.String(32), sa.ForeignKey("order_lines.id"), nullable=False),
        sa.Column("drawing", sa.String(120), nullable=False),
        sa.Column("shipped_on", sa.String(10), nullable=False),
        sa.Column("allocations", sa.JSON(), nullable=False),
        sa.Column("actor", sa.String(120), nullable=False),
        sa.Column("note", sa.String(240), nullable=False),
        sa.Column("recorded_at", sa.BigInteger(), nullable=False),
        sa.UniqueConstraint("workshop_id", "number"),
    )


def downgrade():
    raise RuntimeError("Restore a verified pre-upgrade backup to retain protected records.")
