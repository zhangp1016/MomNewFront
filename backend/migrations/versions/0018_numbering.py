"""Factory-scoped resource numbering preferences and persistent prefix counters."""

import sqlalchemy as sa
from alembic import op

revision = "0018_numbering"
down_revision = "0017_service"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "resource_numbering",
        sa.Column("workshop_id", sa.String(96), sa.ForeignKey("workshops.id"), primary_key=True),
        sa.Column("rules", sa.JSON(), nullable=False),
    )
    op.create_table(
        "resource_sequences",
        sa.Column("workshop_id", sa.String(96), sa.ForeignKey("workshops.id"), primary_key=True),
        sa.Column("prefix", sa.String(12), primary_key=True),
        sa.Column("last_number", sa.BigInteger(), nullable=False),
    )


def downgrade():
    op.drop_table("resource_sequences")
    op.drop_table("resource_numbering")
