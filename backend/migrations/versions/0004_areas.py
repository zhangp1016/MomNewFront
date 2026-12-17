"""One factory per existing workspace. Never pool independent V0.80 namespaces."""

from uuid import uuid4

import sqlalchemy as sa
from alembic import op

revision = "0004_areas"
down_revision = "0003_inspection"
branch_labels = None
depends_on = None

LINKS = (
    ("accounts", "last_area_id"),
    ("login_sessions", "area_id"),
    ("stations", "area_id"),
    ("assets", "area_id"),
    ("file_revisions", "area_id"),
)


def upgrade():
    db = op.get_bind()
    op.create_table(
        "factories",
        sa.Column("id", sa.String(96), sa.ForeignKey("workshops.id"), primary_key=True),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("handoff_mode", sa.String(12), nullable=False),
        sa.CheckConstraint("handoff_mode IN ('simple', 'strict')", name="factory_handoff_mode"),
    )
    op.create_table(
        "workshop_areas",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("factory_id", sa.String(96), sa.ForeignKey("factories.id"), nullable=False),
        sa.Column("code", sa.String(40), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("kind", sa.String(24), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.UniqueConstraint("factory_id", "code"),
        sa.UniqueConstraint("factory_id", "name"),
    )
    op.create_table(
        "area_grants",
        sa.Column("account_id", sa.String(32), sa.ForeignKey("accounts.id"), primary_key=True),
        sa.Column("area_id", sa.String(32), sa.ForeignKey("workshop_areas.id"), primary_key=True),
        sa.Column("roles", sa.JSON(), nullable=False),
        sa.Column("station_ids", sa.JSON(none_as_null=True), nullable=True),
    )
    # Inline REFERENCES avoids replacing a SQLite parent table under live foreign keys.
    for table, column in LINKS:
        op.execute(f"ALTER TABLE {table} ADD COLUMN {column} VARCHAR(32) REFERENCES workshop_areas(id)")
    op.create_index("ix_stations_area_id", "stations", ["area_id"])
    roots = db.execute(
        sa.text("SELECT w.id,w.name FROM workshops w JOIN workspaces s ON s.workshop_id=w.id")
    ).all()
    for root, name in roots:
        params = {"root": root, "area": uuid4().hex, "name": name, "code": root[:40]}
        db.execute(
            sa.text("INSERT INTO factories (id,name,handoff_mode) VALUES (:root,:name,'simple')"), params
        )
        db.execute(
            sa.text(
                "INSERT INTO workshop_areas (id,factory_id,code,name,kind,active) "
                "VALUES (:area,:root,:code,:name,'machining',TRUE)"
            ),
            params,
        )
        db.execute(sa.text("UPDATE stations SET area_id=:area WHERE workshop_id=:root"), params)
        db.execute(sa.text("UPDATE file_revisions SET area_id=:area WHERE workshop_id=:root"), params)
        db.execute(
            sa.text("UPDATE assets SET area_id=:area WHERE workshop_id=:root AND station_id IS NOT NULL"),
            params,
        )
        # Existing "all stations" meant the original workshop only. A new area
        # must not implicitly enlarge the permissions of legacy employees.
        staff = db.execute(
            sa.text(
                "SELECT a.id AS account_id,a.roles,m.station_ids FROM accounts a "
                "JOIN memberships m ON m.id=a.membership_id WHERE a.workshop_id=:root"
            ).columns(account_id=sa.String(), roles=sa.JSON(), station_ids=sa.JSON()),
            params,
        ).all()
        grants = sa.table(
            "area_grants",
            sa.column("account_id", sa.String()),
            sa.column("area_id", sa.String()),
            sa.column("roles", sa.JSON()),
            sa.column("station_ids", sa.JSON(none_as_null=True)),
        )
        for employee, roles, station_ids in staff:
            if "admin" not in roles:
                db.execute(
                    grants.insert().values(
                        account_id=employee, area_id=params["area"], roles=roles, station_ids=station_ids
                    )
                )
    # Identity-only installations have no manufacturing workspace until CLI adoption.


def downgrade():
    db = op.get_bind()
    if db.scalar(sa.text("SELECT COUNT(*) FROM area_grants")) or db.scalar(
        sa.text(
            "SELECT COUNT(*) FROM (SELECT factory_id FROM workshop_areas "
            "GROUP BY factory_id HAVING COUNT(*)>1) AS multi"
        )
    ):
        raise RuntimeError("Restore a pre-upgrade backup instead of discarding workshop permissions.")
    op.drop_index("ix_stations_area_id", table_name="stations")
    for table, column in reversed(LINKS):
        op.drop_column(table, column)
    op.drop_table("area_grants")
    op.drop_table("workshop_areas")
    op.drop_table("factories")
