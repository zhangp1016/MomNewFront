"""Independent visual catalogue preferences and explicit engineering releases."""

import sqlalchemy as sa
from alembic import op

revision = "0021_model_library"
down_revision = "0020_types"
branch_labels = None
depends_on = None


def upgrade():
    # Never update an existing preset, version, layout, or choice. Keeping the provenance
    # ID optional also lets older geometry variants keep their original (unknown) source.
    op.add_column("scene_models", sa.Column("hidden", sa.Boolean(), nullable=False, server_default="0"))
    op.add_column("scene_models", sa.Column("template_id", sa.String(32)))
    op.create_table(
        "model_clients",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("workshop_id", sa.String(96), sa.ForeignKey("workshops.id"), nullable=False),
        sa.Column("code", sa.String(40), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("access", sa.String(12), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.UniqueConstraint("workshop_id", "code"),
        sa.CheckConstraint("access IN ('query', 'download')", name="model_client_access"),
    )
    op.create_index("ix_model_clients_workshop_id", "model_clients", ["workshop_id"])
    op.create_table(
        "model_grants",
        sa.Column("model_id", sa.String(32), sa.ForeignKey("resource_models.id"), primary_key=True),
        sa.Column("client_id", sa.String(32), sa.ForeignKey("model_clients.id"), primary_key=True),
        sa.Column("revision", sa.BigInteger(), nullable=False),
        sa.Column("actor", sa.String(120), nullable=False),
        sa.Column("recorded_at", sa.BigInteger(), nullable=False),
    )
    op.create_index("ix_model_grants_client_id", "model_grants", ["client_id"])


def downgrade():
    raise RuntimeError("Restore the pre-upgrade backup to preserve model permissions and references.")
