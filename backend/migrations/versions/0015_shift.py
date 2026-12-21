"""Starting balances and signed shift comparisons, without synthetic production history."""

import sqlalchemy as sa
from alembic import op

revision = "0015_shift"
down_revision = "0014_inspection"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("batches", sa.Column("opening", sa.JSON(), nullable=True))
    op.create_table(
        "shift_reports",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("workshop_id", sa.String(96), sa.ForeignKey("workshops.id"), nullable=False),
        sa.Column("operator_id", sa.String(96), sa.ForeignKey("people.id"), nullable=False),
        sa.Column("operator_name", sa.String(120), nullable=False),
        sa.Column("recorded_at", sa.BigInteger(), nullable=False),
        sa.Column("revision", sa.BigInteger(), nullable=False),
        sa.Column("day", sa.String(10), nullable=False),
        sa.Column("shift", sa.String(20), nullable=False),
        sa.Column("evidence", sa.JSON(), nullable=False),
    )
    op.create_index("ix_shift_reports_workshop_id", "shift_reports", ["workshop_id"])
    op.create_index("ix_shift_day", "shift_reports", ["workshop_id", "day", "shift", "revision"])
    op.create_index("ix_production_time", "production_records", ["workshop_id", "recorded_at"])


def downgrade():
    op.drop_index("ix_production_time", table_name="production_records")
    op.drop_table("shift_reports")
    op.drop_column("batches", "opening")
