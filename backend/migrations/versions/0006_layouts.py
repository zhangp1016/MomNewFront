"""Give each factory a visual catalogue and versioned workshop layouts."""

import sqlalchemy as sa
from alembic import op

from minimom.factory.scene_defaults import seed_models

revision = "0006_layouts"
down_revision = "0005_handoffs"
branch_labels = None
depends_on = None


def upgrade():
    models = op.create_table(
        "scene_models",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("workshop_id", sa.String(96), sa.ForeignKey("workshops.id"), nullable=False),
        sa.Column("code", sa.String(40), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("kind", sa.String(24), nullable=False),
        sa.Column("width", sa.Float(), nullable=False),
        sa.Column("depth", sa.Float(), nullable=False),
        sa.Column("builtin", sa.Boolean(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("source_id", sa.String(32), sa.ForeignKey("resource_models.id")),
        sa.UniqueConstraint("workshop_id", "code"),
    )
    op.create_index("ix_scene_models_workshop_id", "scene_models", ["workshop_id"])
    op.create_table(
        "layout_revisions",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("workshop_id", sa.String(96), sa.ForeignKey("workshops.id"), nullable=False),
        sa.Column("area_id", sa.String(32), sa.ForeignKey("workshop_areas.id"), nullable=False),
        sa.Column("revision", sa.BigInteger(), nullable=False),
        sa.Column("recorded_at", sa.BigInteger(), nullable=False),
        sa.Column("actor", sa.String(120), nullable=False),
        sa.Column("plan", sa.JSON(), nullable=False),
        sa.UniqueConstraint("area_id", "revision"),
    )
    op.create_index("ix_layout_revisions_workshop_id", "layout_revisions", ["workshop_id"])
    factories = op.get_bind().scalars(sa.text("SELECT id FROM factories")).all()
    for factory in factories:
        op.bulk_insert(models, list(seed_models(factory)))


def downgrade():
    conn = op.get_bind()
    if conn.scalar(sa.text("SELECT COUNT(*) FROM layout_revisions")) or conn.scalar(
        sa.text("SELECT COUNT(*) FROM scene_models WHERE NOT builtin OR NOT active")
    ):
        raise RuntimeError("Restore a pre-upgrade backup to retain the model library and floor plans.")
    op.drop_table("layout_revisions")
    op.drop_table("scene_models")
