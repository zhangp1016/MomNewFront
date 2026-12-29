"""Factory-specific installation profiles, named equipment types and new visual presets."""

import sqlalchemy as sa
from alembic import op

from minimom.factory.scene_defaults import installation_models

revision = "0020_types"
down_revision = "0019_equipment"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("factories", sa.Column("installation_types", sa.JSON()))
    op.add_column("stations", sa.Column("profile_id", sa.String(32)))
    op.add_column("stations", sa.Column("creation_source", sa.String(16)))
    op.add_column("resource_specs", sa.Column("equipment_type_id", sa.String(32)))
    # Keep broad legacy classifications implicit. A VMC-shaped default and a
    # human-entered name are both insufficient evidence of spindle orientation.
    db = op.get_bind()
    scenes = sa.Table("scene_models", sa.MetaData(), autoload_with=db)
    for shop in db.scalars(sa.text("SELECT id FROM factories")).all():
        taken = set(db.scalars(sa.select(scenes.c.code).where(scenes.c.workshop_id == shop)))
        db.execute(scenes.insert(), list(installation_models(shop, taken)))


def downgrade():
    raise RuntimeError("Restore the pre-upgrade backup to preserve identifiers and installation rules.")
