"""Separate evidence for per-channel, per-configuration point checks."""

import sqlalchemy as sa
from alembic import op

revision = "0016_commission"
down_revision = "0015_shift"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "point_checks",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("workshop_id", sa.String(96), sa.ForeignKey("workshops.id"), nullable=False),
        sa.Column("channel_id", sa.String(32), sa.ForeignKey("machine_channels.id"), nullable=False),
        sa.Column("revision", sa.BigInteger(), nullable=False),
        sa.Column("operator_id", sa.String(96), sa.ForeignKey("people.id"), nullable=False),
        sa.Column("operator_name", sa.String(120), nullable=False),
        sa.Column("recorded_at", sa.BigInteger(), nullable=False),
        sa.Column("evidence", sa.JSON(), nullable=False),
    )
    op.create_index("ix_point_checks_workshop_id", "point_checks", ["workshop_id"])
    op.create_index("ix_point_check_channel", "point_checks", ["channel_id", "revision"])


def downgrade():
    op.drop_table("point_checks")
