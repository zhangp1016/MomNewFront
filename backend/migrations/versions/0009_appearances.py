"""Versioned resource appearances and shared workshop/panorama variants."""

import sqlalchemy as sa
from alembic import op

from minimom.factory.scene_defaults import additional_models

revision = "0009_appearances"
down_revision = "0008_devices"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("resource_specs", sa.Column("brand", sa.String(120)))
    op.add_column("scene_models", sa.Column("shape", sa.String(24)))
    op.add_column("scene_models", sa.Column("front", sa.Integer(), nullable=False, server_default="0"))
    # Inline nullable FK also works on SQLite without rebuilding the catalogue or losing IDs.
    op.execute(
        "ALTER TABLE scene_models ADD COLUMN detail_source_id VARCHAR(32) REFERENCES resource_models(id)"
    )
    op.execute(
        "ALTER TABLE scene_models ADD COLUMN facility_file_id VARCHAR(32) REFERENCES file_revisions(id)"
    )
    op.create_table(
        "appearance_choices",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("workshop_id", sa.String(96), sa.ForeignKey("workshops.id"), nullable=False),
        sa.Column("resource_id", sa.String(32), sa.ForeignKey("resource_specs.id"), nullable=False),
        sa.Column("asset_id", sa.String(32), sa.ForeignKey("assets.id")),
        sa.Column("model_id", sa.String(32), sa.ForeignKey("scene_models.id")),
        sa.Column("revision", sa.BigInteger(), nullable=False),
        sa.Column("recorded_at", sa.BigInteger(), nullable=False),
        sa.Column("actor", sa.String(120), nullable=False),
    )
    op.create_index("ix_appearance_choices_workshop_id", "appearance_choices", ["workshop_id"])
    op.create_index("ix_appearance_targets", "appearance_choices", ["resource_id", "asset_id", "revision"])
    db = op.get_bind()
    scenes = sa.Table("scene_models", sa.MetaData(), autoload_with=db)
    for factory in db.scalars(sa.text("SELECT id FROM factories")).all():
        codes = set(db.scalars(sa.select(scenes.c.code).where(scenes.c.workshop_id == factory)))
        db.execute(scenes.insert(), list(additional_models(factory, codes)))


def downgrade():
    raise RuntimeError("Restore a pre-upgrade backup to preserve appearance history and layout references.")
