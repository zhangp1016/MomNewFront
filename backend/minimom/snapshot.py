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


def validate(copy: sqlite3.Connection, head: str) -> int:
    copy.execute("PRAGMA trusted_schema = OFF")
    tables = {row[0] for row in copy.execute("SELECT name FROM sqlite_schema WHERE type='table'")}
    if not set(Base.metadata.tables) <= tables:
        raise SnapshotError("Missing MiniMOM tables.")
    if copy.execute("SELECT version_num FROM alembic_version").fetchall() != [(head,)]:
        raise SnapshotError("Use the MiniMOM release that created this database.")
    if copy.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
        raise SnapshotError("SQLite integrity check failed.")
    if copy.execute("PRAGMA foreign_key_check").fetchone():
        raise SnapshotError("Broken references in this database.")
    count = 0
    for size, expected, content in copy.execute("SELECT size,sha256,content FROM file_revisions"):
        if len(content) != size or hashlib.sha256(content).hexdigest() != expected:
            raise SnapshotError("File verification failed.")
        count += 1
    return count


def snapshot(db: Database, path: Path, *, restore: bool = False) -> str:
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
            verified = validate(copy, db.head)
            copy.execute("PRAGMA journal_mode = DELETE")
            # A backup must not allow old browsers or one-time tickets to sign back in.
            with copy:
                copy.execute("DELETE FROM login_sessions")
                copy.execute("DELETE FROM login_tickets")
        with tmp.open("rb") as f:
            os.fsync(f.fileno())
        os.link(tmp, target)
    return f"Verified {db.head}, {verified} file(s). Created {target}. Sign in again after restoring."
