"""Local file snapshots. Always validate a private copy before publishing it at a new path."""

import hashlib
import os
import sqlite3
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from sqlalchemy.engine import make_url

from .db import Base, Database


class SnapshotError(ValueError):
    pass


V080 = "0003_inspection"
V086 = "0005_handoffs"
V090 = "0006_layouts"
V099 = "0007_workbench"
V0991 = "0008_devices"
V0999 = "0009_appearances"
V09919 = "0010_product_catalog"
V09934 = "0011_production"
V09939 = "0012_assistant"
V09955 = "0013_decisions"
DECISION_TABLES = {"decision_profiles", "decision_records"}
ASSISTANT_TABLES = {
    "assistant_preferences",
    "assistant_threads",
    "assistant_turns",
    "assistant_services",
    "assistant_credentials",
}
CATALOG_TABLES = {"product_categories", "product_tags", "product_marks"}
PILOT_TABLES = {"machine_channels", "machine_samples", "monitor_cases", "program_issues", "assistant_runs"}
RELEASE_TABLES = {"delivery_notes", "drawing_receipts", "order_drafts"}
NEW_TABLES = {"factories", "workshop_areas", "area_grants", "handoffs"}
LAYOUT_TABLES = {"scene_models", "layout_revisions"}


def validate(copy: sqlite3.Connection, head: str) -> int:
    copy.execute("PRAGMA trusted_schema = OFF")
    tables = {row[0] for row in copy.execute("SELECT name FROM sqlite_schema WHERE type='table'")}
    expected_tables = set(Base.metadata.tables)
    if head < "0021_model_library":
        expected_tables -= {"model_clients", "model_grants"}
    elif not {"hidden", "template_id"} <= {r[1] for r in copy.execute("PRAGMA table_info(scene_models)")}:
        raise SnapshotError("Missing scene catalogue columns.")
    if head < "0018_numbering":
        expected_tables -= {"resource_numbering", "resource_sequences"}
    if head < "0017_service":
        expected_tables.discard("machine_service")
    if head < "0016_commission":
        expected_tables.discard("point_checks")
    if head in (V080, V086, V090, V099, V0991, V0999, V09919, V09934, V09939, V09955, "0014_inspection"):
        expected_tables.discard("shift_reports")
    if head in (V080, V086, V090, V099, V0991, V0999, V09919, V09934, V09939):
        expected_tables -= DECISION_TABLES
        if tables & DECISION_TABLES:
            raise SnapshotError("Unexpected decision tables in a pre-V0.99.40 database.")
    if head in (V080, V086, V090, V099, V0991, V0999, V09919, V09934):
        expected_tables -= ASSISTANT_TABLES
        if tables & ASSISTANT_TABLES:
            raise SnapshotError("Unexpected assistant tables in a pre-V0.99.35 database.")
    if head in (V080, V086, V090, V099, V0991, V0999, V09919):
        expected_tables.discard("stock_moves")
        if "stock_moves" in tables:
            raise SnapshotError("Unexpected inventory records in a pre-V0.99.20 database.")
    if head in (V080, V086, V090, V099, V0991, V0999):
        expected_tables -= CATALOG_TABLES
        if tables & CATALOG_TABLES:
            raise SnapshotError("Unexpected product catalog tables in a pre-V0.99.10 database.")
    if head in (V080, V086, V090, V099, V0991):
        expected_tables.discard("appearance_choices")
        if "appearance_choices" in tables:
            raise SnapshotError("Unexpected appearance choices in a pre-V0.99.4 database.")
    if head in (V080, V086, V090, V099):
        expected_tables -= PILOT_TABLES
        if tables & PILOT_TABLES:
            raise SnapshotError("Unexpected pilot tables in a pre-pilot database.")
    if head in (V080, V086, V090):
        expected_tables -= RELEASE_TABLES
        if tables & RELEASE_TABLES:
            raise SnapshotError("Unexpected workbench tables in a pre-V0.99 database.")
    if head in (V080, V086):
        expected_tables -= LAYOUT_TABLES
        if LAYOUT_TABLES & tables:
            raise SnapshotError("Unexpected layout tables in a pre-layout database.")
    if head == V080:
        expected_tables -= NEW_TABLES
        if NEW_TABLES & tables:
            raise SnapshotError("Unexpected multi-workshop tables in a V0.80 database.")
    if not expected_tables <= tables:
        raise SnapshotError("Missing MiniMOM tables.")
    if copy.execute("SELECT version_num FROM alembic_version").fetchall() != [(head,)]:
        raise SnapshotError("Use the MiniMOM release that created this database.")
    if head >= "0019_equipment":
        for table, field in (("resource_specs", "station_kind"), ("assets", "previous_storage")):
            if field not in {row[1] for row in copy.execute(f"PRAGMA table_info({table})")}:
                raise SnapshotError("Missing equipment location or compatibility column.")
    if head >= "0020_types":
        for table, fields in (
            ("factories", {"installation_types"}),
            ("stations", {"profile_id", "creation_source"}),
            ("resource_specs", {"equipment_type_id"}),
        ):
            if not fields <= {row[1] for row in copy.execute(f"PRAGMA table_info({table})")}:
                raise SnapshotError("Missing equipment or station profile columns.")
    if head not in (
        V080,
        V086,
        V090,
        V099,
        V0991,
        V0999,
        V09919,
        V09934,
        V09939,
        V09955,
    ) and "inspection" not in {row[1] for row in copy.execute("PRAGMA table_info(process_versions)")}:
        raise SnapshotError("Missing version inspection column.")
    if copy.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
        raise SnapshotError("SQLite integrity check failed.")
    if copy.execute("PRAGMA foreign_key_check").fetchone():
        raise SnapshotError("Broken references in this database.")
    count = 0
    for size, expected, content in copy.execute("SELECT size,sha256,content FROM file_revisions"):
        if len(content) != size or hashlib.sha256(content).hexdigest() != expected:
            raise SnapshotError("File verification failed.")
        count += 1
    if head >= V09934:
        from .release import GATES

        for check, statement in GATES.items():
            if copy.execute(statement).fetchone()[0]:
                raise SnapshotError("Audit failed: " + check)
    return count


def snapshot(
    db: Database,
    path: Path,
    *,
    restore: bool = False,
    from_v080: bool = False,
    from_v086: bool = False,
    from_v090: bool = False,
    from_v099: bool = False,
    from_v0991: bool = False,
    from_v0999: bool = False,
    from_v09919: bool = False,
    from_v09934: bool = False,
    from_v09939: bool = False,
    from_v09955: bool = False,
    from_v09968: bool = False,
    from_service: bool = False,
    from_numbering: bool = False,
    from_equipment: bool = False,
    from_types: bool = False,
) -> str:
    url = make_url(db.settings.database_url.get_secret_value())
    if url.drivername != "sqlite+aiosqlite" or not url.database or url.database == ":memory:":
        raise SnapshotError("Requires a local SQLite file. Use pg_dump and pg_restore for PostgreSQL.")
    source, target = Path(url.database).absolute(), path.absolute()
    if restore:
        source, target = target, source
    if not source.is_file():
        raise SnapshotError("Source file not found.")
    if any(os.path.lexists(str(target) + suffix) for suffix in ("", "-wal", "-shm", "-journal")):
        raise SnapshotError("Destination already exists. Choose a new database path.")
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    # Keep staging and the destination on the same mount. link() fails on an existing file.
    with TemporaryDirectory(prefix=".minimom-", dir=target.parent) as stage:
        tmp = Path(stage) / "copy.db"
        tmp.touch(mode=0o600, exist_ok=False)
        with closing(sqlite3.connect(tmp)) as copy:
            with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as original:
                original.backup(copy)
            revision = (
                V080
                if from_v080
                else V086
                if from_v086
                else V090
                if from_v090
                else V099
                if from_v099
                else V0991
                if from_v0991
                else V0999
                if from_v0999
                else V09919
                if from_v09919
                else V09934
                if from_v09934
                else V09939
                if from_v09939
                else V09955
                if from_v09955
                else "0016_commission"
                if from_v09968
                else "0017_service"
                if from_service
                else "0018_numbering"
                if from_numbering
                else "0019_equipment"
                if from_equipment
                else "0020_types"
                if from_types
                else db.head
            )
            verified = validate(copy, revision)
            copy.execute("PRAGMA journal_mode = DELETE")
            # A backup must not allow old browsers or one-time tickets to sign back in.
            with copy:
                copy.execute("DELETE FROM login_sessions")
                copy.execute("DELETE FROM login_tickets")
                if revision >= V09939:
                    copy.execute(
                        "DELETE FROM assistant_credentials WHERE service_id IN "
                        "(SELECT id FROM assistant_services WHERE slot='tested')"
                    )
                    copy.execute("DELETE FROM assistant_services WHERE slot='tested'")
        with tmp.open("rb") as f:
            os.fsync(f.fileno())
        os.link(tmp, target)
    instruction = "Run migrate before serving." if revision != db.head else "Sign in again after restoring."
    return f"Verified {revision}, {verified} file(s). Created {target}. {instruction}"
