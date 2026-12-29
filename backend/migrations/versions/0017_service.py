"""Append-only maintenance records for installed machines."""

import sqlalchemy as sa
from alembic import op

revision = "0017_service"
down_revision = "0016_commission"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "machine_service",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("workshop_id", sa.String(96), sa.ForeignKey("workshops.id"), nullable=False),
        sa.Column("asset_id", sa.String(32), sa.ForeignKey("assets.id"), nullable=False),
        sa.Column("station_id", sa.String(32), sa.ForeignKey("stations.id"), nullable=False),
        sa.Column("station_code", sa.String(40), nullable=False),
        sa.Column("revision", sa.BigInteger(), nullable=False),
        sa.Column("operator_id", sa.String(96), sa.ForeignKey("people.id"), nullable=False),
        sa.Column("operator_name", sa.String(120), nullable=False),
        sa.Column("recorded_at", sa.BigInteger(), nullable=False),
        sa.Column("category", sa.String(16), nullable=False),
        sa.Column("tool", sa.String(40)),
        sa.Column("next_due", sa.String(10)),
        sa.Column("note", sa.String(240), nullable=False),
    )
    op.create_index("ix_machine_service_workshop_id", "machine_service", ["workshop_id"])
    op.create_index("ix_service_asset", "machine_service", ["asset_id", "revision"])


def downgrade():
    op.drop_table("machine_service")
