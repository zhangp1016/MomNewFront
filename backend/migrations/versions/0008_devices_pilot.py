"""Read-only machine channels, independent evidence and controlled file hand-off."""

import sqlalchemy as sa
from alembic import op

revision = "0008_devices"
down_revision = "0007_workbench"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "assistant_runs",
        sa.Column("actor_id", sa.String(length=96), nullable=False),
        sa.Column("area_id", sa.String(length=32), nullable=True),
        sa.Column("started_at", sa.BigInteger(), nullable=False),
        sa.Column("request_id", sa.String(length=32), nullable=False),
        sa.Column("mode", sa.String(length=24), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("operation", sa.String(length=40), nullable=True),
        sa.Column("elapsed_ms", sa.Integer(), nullable=True),
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("workshop_id", sa.String(length=96), nullable=False),
        sa.ForeignKeyConstraint(
            ["actor_id"],
            ["people.id"],
        ),
        sa.ForeignKeyConstraint(
            ["workshop_id"],
            ["workshops.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_assistant_budget", "assistant_runs", ["actor_id", "started_at"], unique=False)
    op.create_index(op.f("ix_assistant_runs_workshop_id"), "assistant_runs", ["workshop_id"], unique=False)
    op.create_table(
        "machine_channels",
        sa.Column("asset_id", sa.String(length=32), nullable=False),
        sa.Column("station_id", sa.String(length=32), nullable=False),
        sa.Column("area_id", sa.String(length=32), nullable=False),
        sa.Column("active_station", sa.String(length=32), nullable=True),
        sa.Column("token_hash", sa.String(length=64), nullable=True),
        sa.Column("source", sa.String(length=120), nullable=False),
        sa.Column("controller", sa.String(length=120), nullable=False),
        sa.Column("serial", sa.String(length=120), nullable=False),
        sa.Column("stale_seconds", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.BigInteger(), nullable=False),
        sa.Column("revoked_at", sa.BigInteger(), nullable=True),
        sa.Column("last_sample", sa.JSON(), nullable=True),
        sa.Column("pruned_at", sa.BigInteger(), nullable=False),
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("workshop_id", sa.String(length=96), nullable=False),
        sa.ForeignKeyConstraint(
            ["area_id"],
            ["workshop_areas.id"],
        ),
        sa.ForeignKeyConstraint(
            ["asset_id"],
            ["assets.id"],
        ),
        sa.ForeignKeyConstraint(
            ["station_id"],
            ["stations.id"],
        ),
        sa.ForeignKeyConstraint(
            ["workshop_id"],
            ["workshops.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("token_hash"),
        sa.UniqueConstraint("workshop_id", "active_station"),
    )
    op.create_index(
        op.f("ix_machine_channels_workshop_id"), "machine_channels", ["workshop_id"], unique=False
    )
    op.create_table(
        "machine_samples",
        sa.Column("channel_id", sa.String(length=32), nullable=False),
        sa.Column("seq", sa.BigInteger(), nullable=False),
        sa.Column("captured_ms", sa.BigInteger(), nullable=False),
        sa.Column("received_ms", sa.BigInteger(), nullable=False),
        sa.Column("sample", sa.JSON(), nullable=False),
        sa.ForeignKeyConstraint(
            ["channel_id"],
            ["machine_channels.id"],
        ),
        sa.PrimaryKeyConstraint("channel_id", "seq"),
    )
    op.create_index("ix_samples_time", "machine_samples", ["channel_id", "captured_ms"], unique=False)
    op.create_table(
        "monitor_cases",
        sa.Column("station_id", sa.String(length=32), nullable=False),
        sa.Column("asset_id", sa.String(length=32), nullable=True),
        sa.Column("task_id", sa.String(length=32), nullable=True),
        sa.Column("channel_id", sa.String(length=32), nullable=True),
        sa.Column("event_ref", sa.String(length=96), nullable=True),
        sa.Column("category", sa.String(length=24), nullable=False),
        sa.Column("state", sa.String(length=24), nullable=False),
        sa.Column("opened_at", sa.BigInteger(), nullable=False),
        sa.Column("evidence", sa.JSON(), nullable=False),
        sa.Column("feedback", sa.JSON(), nullable=True),
        sa.Column("events", sa.JSON(), nullable=False),
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("workshop_id", sa.String(length=96), nullable=False),
        sa.ForeignKeyConstraint(
            ["asset_id"],
            ["assets.id"],
        ),
        sa.ForeignKeyConstraint(
            ["channel_id"],
            ["machine_channels.id"],
        ),
        sa.ForeignKeyConstraint(
            ["station_id"],
            ["stations.id"],
        ),
        sa.ForeignKeyConstraint(
            ["task_id"],
            ["tasks.id"],
        ),
        sa.ForeignKeyConstraint(
            ["workshop_id"],
            ["workshops.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("channel_id", "event_ref"),
    )
    op.create_index("ix_cases_station", "monitor_cases", ["station_id", "opened_at"], unique=False)
    op.create_index(op.f("ix_monitor_cases_workshop_id"), "monitor_cases", ["workshop_id"], unique=False)
    op.create_table(
        "program_issues",
        sa.Column("station_id", sa.String(length=32), nullable=False),
        sa.Column("asset_id", sa.String(length=32), nullable=False),
        sa.Column("task_id", sa.String(length=32), nullable=False),
        sa.Column("operation_id", sa.String(length=32), nullable=False),
        sa.Column("version_id", sa.String(length=32), nullable=False),
        sa.Column("file_id", sa.String(length=32), nullable=False),
        sa.Column("return_id", sa.String(length=32), nullable=True),
        sa.Column("expires_at", sa.BigInteger(), nullable=False),
        sa.Column("comparison", sa.JSON(), nullable=True),
        sa.Column("state", sa.String(length=24), nullable=False),
        sa.Column("created_at", sa.BigInteger(), nullable=False),
        sa.Column("target", sa.JSON(), nullable=False),
        sa.Column("events", sa.JSON(), nullable=False),
        sa.Column("id", sa.String(length=32), nullable=False),
        sa.Column("workshop_id", sa.String(length=96), nullable=False),
        sa.ForeignKeyConstraint(
            ["asset_id"],
            ["assets.id"],
        ),
        sa.ForeignKeyConstraint(
            ["file_id"],
            ["file_revisions.id"],
        ),
        sa.ForeignKeyConstraint(
            ["return_id"],
            ["file_revisions.id"],
        ),
        sa.ForeignKeyConstraint(
            ["station_id"],
            ["stations.id"],
        ),
        sa.ForeignKeyConstraint(
            ["version_id"],
            ["process_versions.id"],
        ),
        sa.ForeignKeyConstraint(
            ["workshop_id"],
            ["workshops.id"],
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_issues_station", "program_issues", ["station_id", "created_at"], unique=False)
    op.create_index(op.f("ix_program_issues_workshop_id"), "program_issues", ["workshop_id"], unique=False)


def downgrade():
    op.drop_index(op.f("ix_program_issues_workshop_id"), table_name="program_issues")
    op.drop_index("ix_issues_station", table_name="program_issues")
    op.drop_table("program_issues")
    op.drop_index(op.f("ix_monitor_cases_workshop_id"), table_name="monitor_cases")
    op.drop_index("ix_cases_station", table_name="monitor_cases")
    op.drop_table("monitor_cases")
    op.drop_index("ix_samples_time", table_name="machine_samples")
    op.drop_table("machine_samples")
    op.drop_index(op.f("ix_machine_channels_workshop_id"), table_name="machine_channels")
    op.drop_table("machine_channels")
    op.drop_index(op.f("ix_assistant_runs_workshop_id"), table_name="assistant_runs")
    op.drop_index("ix_assistant_budget", table_name="assistant_runs")
    op.drop_table("assistant_runs")
    # ### end Alembic commands ###
