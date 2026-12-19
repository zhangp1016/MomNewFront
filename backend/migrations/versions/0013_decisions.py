"""Opt-in planning assumptions and independent decision review records."""

import sqlalchemy as sa
from alembic import op

revision = "0013_decisions"
down_revision = "0012_assistant"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "decision_profiles",
        sa.Column("workshop_id", sa.String(96), sa.ForeignKey("workshops.id"), primary_key=True),
        sa.Column("actor_id", sa.String(96), sa.ForeignKey("people.id"), nullable=False),
        sa.Column("changed_at", sa.BigInteger(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("settings", sa.JSON(), nullable=False),
    )
    op.create_table(
        "decision_records",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("workshop_id", sa.String(96), sa.ForeignKey("workshops.id"), nullable=False),
        sa.Column("actor_id", sa.String(96), sa.ForeignKey("people.id")),
        sa.Column("token", sa.String(96), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("recorded_at", sa.BigInteger(), nullable=False),
        sa.Column("revision", sa.BigInteger(), nullable=False),
        sa.Column("profile_version", sa.Integer(), nullable=False),
        sa.Column("evidence", sa.JSON(), nullable=False),
        sa.UniqueConstraint("workshop_id", "token", name="uq_decision_token"),
    )
    op.create_index("ix_decision_records_workshop_id", "decision_records", ["workshop_id"])
    op.create_index("ix_decision_time", "decision_records", ["workshop_id", "recorded_at"])


def downgrade():
    op.drop_table("decision_records")
    op.drop_table("decision_profiles")
