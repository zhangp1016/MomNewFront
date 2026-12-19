"""Private assistant history, preferences and factory-scoped model configuration."""

import sqlalchemy as sa
from alembic import op

revision = "0012_assistant"
down_revision = "0011_production"
branch_labels = None
depends_on = None


def factory(pk=False):
    return sa.Column(
        "workshop_id", sa.String(96), sa.ForeignKey("workshops.id"), primary_key=pk, nullable=False
    )


def owner(pk=False):
    return sa.Column("actor_id", sa.String(96), sa.ForeignKey("people.id"), primary_key=pk, nullable=False)


def upgrade():
    op.create_table(
        "assistant_preferences",
        factory(True),
        owner(True),
        sa.Column("temporary", sa.Boolean(), nullable=False),
        sa.Column("pins", sa.JSON(), nullable=False),
    )
    op.create_table(
        "assistant_threads",
        sa.Column("id", sa.String(32), primary_key=True),
        factory(),
        owner(),
        sa.Column("access", sa.String(64), nullable=False),
        sa.Column("title", sa.String(96), nullable=False),
        sa.Column("anchor", sa.JSON(), nullable=False),
        sa.Column("updated_at", sa.BigInteger(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
    )
    op.create_index("ix_assistant_threads_workshop_id", "assistant_threads", ["workshop_id"])
    op.create_index("ix_assistant_owner", "assistant_threads", ["workshop_id", "actor_id", "updated_at"])
    op.create_table(
        "assistant_turns",
        sa.Column(
            "thread_id",
            sa.String(32),
            sa.ForeignKey("assistant_threads.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("sequence", sa.Integer(), primary_key=True),
        sa.Column("recorded_at", sa.BigInteger(), nullable=False),
        sa.Column("question", sa.String(360), nullable=False),
        sa.Column("snapshot", sa.JSON(), nullable=False),
    )
    op.create_index("ix_assistant_turns_recorded_at", "assistant_turns", ["recorded_at"])
    op.create_table(
        "assistant_services",
        sa.Column("id", sa.String(32), primary_key=True),
        factory(),
        owner(),
        sa.Column("slot", sa.String(12), nullable=False),
        sa.Column("options", sa.JSON(), nullable=False),
        sa.Column("changed_at", sa.BigInteger(), nullable=False),
        sa.Column("base", sa.String(64)),
        sa.Column("tested_scope", sa.String(64)),
        sa.UniqueConstraint("workshop_id", "slot", name="uq_assistant_service_slot"),
    )
    op.create_index("ix_assistant_services_workshop_id", "assistant_services", ["workshop_id"])
    op.create_table(
        "assistant_credentials",
        sa.Column(
            "service_id",
            sa.String(32),
            sa.ForeignKey("assistant_services.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("encrypted", sa.LargeBinary(), nullable=False),
    )


def downgrade():
    raise RuntimeError("Restore the verified pre-upgrade backup to protect private history and credentials.")
