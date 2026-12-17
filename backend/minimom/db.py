from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import event, inspect, text
from sqlalchemy.engine import Connection, make_url
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from .config import BACKEND, Settings


class Base(DeclarativeBase):
    pass


def migrations(settings: Settings) -> Config:
    cfg = Config(str(BACKEND / "alembic.ini"))
    cfg.attributes["settings"] = settings
    return cfg


def upgrade(conn: Connection, settings: Settings) -> None:
    cfg = migrations(settings)
    cfg.attributes["connection"] = conn
    command.upgrade(cfg, "head")


def _foreign_keys(connection, _record) -> None:
    with_cursor = connection.cursor()
    with_cursor.execute("PRAGMA foreign_keys=ON")
    with_cursor.close()


class Database:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        url = make_url(settings.database_url.get_secret_value())
        if url.get_backend_name() == "sqlite" and url.database and url.database != ":memory:":
            Path(url.database).parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.engine = create_async_engine(url, pool_pre_ping=True, hide_parameters=True)
        if url.get_backend_name() == "sqlite":
            event.listen(self.engine.sync_engine, "connect", _foreign_keys)
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False)
        self.head = ScriptDirectory.from_config(migrations(settings)).get_current_head()

    @asynccontextmanager
    async def transaction(self) -> AsyncIterator[AsyncSession]:
        async with self.sessions.begin() as session:
            yield session

    async def migrate(self) -> None:
        async with self.engine.begin() as conn:
            # sqlite3's legacy mode does not start a transaction for DDL. Include
            # the new tables, column changes and backfill in the same rollback.
            if conn.dialect.name == "sqlite":
                await conn.exec_driver_sql("BEGIN IMMEDIATE")
            await conn.run_sync(upgrade, self.settings)

    async def ready(self) -> bool:
        async with self.engine.connect() as conn:
            tables = await conn.run_sync(lambda c: set(inspect(c).get_table_names()))
            if not Base.metadata.tables.keys() <= tables or "alembic_version" not in tables:
                return False
            return (await conn.scalars(text("SELECT version_num FROM alembic_version"))).all() == [self.head]

    async def close(self) -> None:
        await self.engine.dispose()
