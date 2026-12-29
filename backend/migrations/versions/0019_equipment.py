"""Separate machine compatibility from rendering and storage from installation."""

import sqlalchemy as sa
from alembic import op

revision = "0019_equipment"
down_revision = "0018_numbering"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("resource_specs", sa.Column("station_kind", sa.String(24), nullable=True))
    op.add_column("assets", sa.Column("previous_storage", sa.JSON(), nullable=True))
    # Only unambiguous, structured evidence is usable. Never interpret free text or
    # historical versions of an appearance as a current machine classification.
    op.execute(
        """
        WITH ranked AS (
          SELECT resource_id, model_id, ROW_NUMBER() OVER (
            PARTITION BY resource_id, asset_id ORDER BY revision DESC, id DESC
          ) AS pos FROM appearance_choices
        ), evidence AS (
          SELECT a.resource_id, s.kind FROM assets a
          JOIN stations s ON s.id = a.station_id AND s.workshop_id = a.workshop_id
          WHERE a.active AND s.active
          UNION
          SELECT r.resource_id, m.kind FROM ranked r
          JOIN scene_models m ON m.id = r.model_id WHERE r.pos = 1
        ), unambiguous AS (
          SELECT resource_id, MIN(kind) AS kind FROM evidence
          GROUP BY resource_id HAVING COUNT(DISTINCT kind) = 1
        )
        UPDATE resource_specs SET station_kind = (
          SELECT u.kind FROM unambiguous u WHERE u.resource_id = resource_specs.id
          AND u.kind IN ('mill', 'lathe', 'drill', 'qc')
        ) WHERE kind = 'machine'
        """
    )


def downgrade():
    op.drop_column("assets", "previous_storage")
    op.drop_column("resource_specs", "station_kind")
