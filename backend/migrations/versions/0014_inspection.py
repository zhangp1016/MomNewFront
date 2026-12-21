"""Optional inspection and review rules travel with an immutable process version."""

import sqlalchemy as sa
from alembic import op

revision = "0014_inspection"
down_revision = "0013_decisions"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("process_versions", sa.Column("inspection", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("process_versions", "inspection")
