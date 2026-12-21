"""Operator-initiated backup and isolated restore for a single dedicated PostgreSQL database."""

import asyncio
import hashlib
import os
import re
import subprocess
import tempfile
from pathlib import Path

from sqlalchemy import delete, text

from .factory.tables import AssistantService
from .release import inspect_database


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def pg_env(url, directory):
    if url.drivername != "postgresql+asyncpg" or not re.fullmatch(r"[\w.-]+", url.database or ""):
        raise ValueError("Provide a dedicated PostgreSQL database with a simple name.")
    if url.database in {"postgres", "template0", "template1"}:
        raise ValueError("A dedicated application database is required.")
    if set(url.query) - {"host", "port", "ssl"} or not all(isinstance(v, str) for v in url.query.values()):
        raise ValueError("Only single-host PostgreSQL URLs are supported.")
    if url.host and "host" in url.query or url.port and "port" in url.query:
        raise ValueError("Ambiguous database address.")
    env = {
        k: os.environ[k]
        for k in (
            "PATH",
            "HOME",
            "LANG",
            "LD_LIBRARY_PATH",
            "PGSSLROOTCERT",
            "PGSSLCERT",
            "PGSSLKEY",
            "PGPASSFILE",
        )
        if k in os.environ
    }
    host = url.query.get("host", url.host)
    if not host or "," in host:
        raise ValueError("Specify a single database host or Unix socket directory.")
    env.update(
        PGHOST=host,
        PGPORT=str(url.query.get("port", url.port or 5432)),
        PGDATABASE=url.database,
        PGCONNECT_TIMEOUT="10",
        PGSSLMODE=url.query.get("ssl", "prefer"),
    )
    if url.username:
        env["PGUSER"] = url.username
    if url.password:
        if "\n" in url.password or "\r" in url.password:
            raise ValueError("Use a private libpq passfile for this database.")
        password = url.password.replace("\\", "\\\\").replace(":", "\\:")
        file = directory / "pass"
        with file.open("x") as stream:
            file.chmod(0o600)
            stream.write(f"*:*:*:*:{password}\n")
        env["PGPASSFILE"] = str(file)
    return env


def invoke(url, path, *, restore=False, expected=None):
    with tempfile.TemporaryDirectory(dir=None if restore else path.parent) as temp:
        folder = Path(temp)
        env = pg_env(url, folder)
        args = ["--no-password"]
        if restore:
            if digest(path) != expected:
                raise ValueError("Backup SHA-256 mismatch. Restore not started.")
            args = [
                "pg_restore",
                *args,
                "--exit-on-error",
                "--no-owner",
                "--no-privileges",
                "--single-transaction",
                "--dbname",
                url.database,
                str(path),
            ]
        else:
            tempdump = folder / "factory.dump"
            args = [
                "pg_dump",
                *args,
                "-Fc",
                "--no-privileges",
                "--exclude-table-data=public.login_sessions",
                "--exclude-table-data=public.login_tickets",
                "--file",
                str(tempdump),
            ]
        result = subprocess.run(args, env=env, capture_output=True, check=False)
        if result.returncode:
            raise ValueError(
                "PostgreSQL utility failed. Check versions, storage, connection and permissions."
            )
        if not restore:
            tempdump.chmod(0o600)
            checksum = digest(tempdump)
            os.link(tempdump, path)
            return checksum


async def backup_pg(db, path):
    if db.engine.dialect.name != "postgresql" or not await db.ready():
        raise ValueError("A migrated PostgreSQL database is required.")
    if path.exists() or not path.parent.is_dir():
        raise ValueError("Choose an unused file in a private backup directory.")
    checksum = await asyncio.to_thread(invoke, db.engine.url, path.absolute())
    return {"ok": True, "schema": db.head, "sha256": checksum, "bytes": path.stat().st_size}


async def restore_pg(db, path, expected, target):
    if db.engine.dialect.name != "postgresql" or db.engine.url.database != target:
        raise ValueError("Explicit target must match the new database in the service configuration.")
    if not path.is_file() or path.is_symlink():
        raise ValueError("Provide a regular, trusted backup file.")
    async with db.sessions() as session:
        occupied = await session.scalar(
            text(
                "SELECT EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
                "WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema')"
            )
        )
        if occupied:
            raise ValueError("Refusing to restore over a non-empty database.")
    await asyncio.to_thread(invoke, db.engine.url, path.absolute(), restore=True, expected=expected)
    if not await db.ready():
        raise ValueError("Restored version mismatch. Keep the new database isolated.")
    async with db.transaction() as session:
        if await session.scalar(
            text("SELECT EXISTS(SELECT FROM login_sessions) OR EXISTS(SELECT FROM login_tickets)")
        ):
            raise ValueError("Unexpected prior sessions. Do not activate this database.")
        # Encrypted pending credentials cascade. Active configuration still requires a separate master key.
        await session.execute(delete(AssistantService).where(AssistantService.slot == "tested"))
        if await session.scalar(
            text(
                "SELECT EXISTS(SELECT FROM file_revisions WHERE size<>octet_length(content) "
                "OR sha256<>encode(sha256(content),'hex'))"
            )
        ):
            raise ValueError("File integrity mismatch. Do not activate this database.")
    result = await inspect_database(db)
    return {**result, "isolated": True, "filesVerified": True, "oldSessions": 0}
