"""Opt-in daily SQLite snapshots. Never rotate manual backup files or an unverified copy."""

import asyncio
import hashlib
import logging
import os
from datetime import date, timedelta
from pathlib import Path

from sqlalchemy.engine import make_url

from .snapshot import SnapshotError, snapshot


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def rotate(db, directory: Path, days=14, *, today=None):
    if not 2 <= days <= 365:
        raise SnapshotError("Retention must be between 2 and 365 days.")
    url = make_url(db.settings.database_url.get_secret_value())
    if url.drivername != "sqlite+aiosqlite" or not url.database or url.database == ":memory:":
        raise SnapshotError("Daily snapshots require a local SQLite file.")
    source = Path(url.database).resolve()
    if not source.is_file():
        raise SnapshotError("Source file not found.")
    today = today or date.today()
    # Manual backups and other installations must not share the rotation namespace.
    series = hashlib.sha256(os.fsencode(source)).hexdigest()[:16]
    folder = directory.resolve() / ("minimom-" + series)
    if folder.is_symlink():
        raise SnapshotError("Backup namespace cannot be a symbolic link.")
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    name = folder / (today.isoformat() + ".sqlite3")
    stamp = name.with_suffix(".sha256")
    if name.is_symlink() or stamp.is_symlink():
        raise SnapshotError("Unexpected backup link.")
    if not name.exists():
        if stamp.exists():
            raise SnapshotError("Unexpected marker. Check the backup directory.")
        snapshot(db, name)
        with stamp.open("x", encoding="ascii") as file:
            file.write(digest(name))
            file.flush()
            os.fsync(file.fileno())
    if not stamp.is_file() or stamp.read_text(encoding="ascii") != digest(name):
        raise SnapshotError("Daily backup checksum mismatch. Older files retained.")
    removed = 0
    for marker in folder.glob("????-??-??.sha256"):
        try:
            day = date.fromisoformat(marker.stem)
        except ValueError:
            continue
        if day > today - timedelta(days=days):
            continue
        old = marker.with_suffix(".sqlite3")
        if (
            old == source
            or old.is_symlink()
            or marker.is_symlink()
            or not old.is_file()
            or not marker.is_file()
            or marker.stat().st_size != 64
            or marker.read_bytes() != digest(old).encode("ascii")
        ):
            continue
        old.unlink()
        marker.unlink()
        removed += 1
    return f"Verified {name}. Expired snapshots removed: {removed}."


async def daily_loop(db):
    log = logging.getLogger("minimom.backup")
    completed = None
    while True:
        today = date.today()
        if completed != today:
            try:
                await asyncio.to_thread(
                    rotate, db, db.settings.backup_directory, db.settings.backup_days, today=today
                )
                completed = today
                log.info("Daily SQLite snapshot verified.")
            except Exception as error:
                log.error("Daily backup failed (%s). Check backup storage and schema.", type(error).__name__)
        await asyncio.sleep(900)
