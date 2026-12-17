"""Keep decimal measurements and gauge evidence with the original disposition."""

import sqlalchemy as sa
from alembic import op

revision = "0003_inspection"
down_revision = "0002_factory"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("production_records", sa.Column("measurements", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("production_records", "measurements")
