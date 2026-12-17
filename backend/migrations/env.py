"""Online migrations only. The CLI and temporary test databases share the same revisions."""

import asyncio

from alembic import context
from sqlalchemy.engine import Connection

from minimom.config import Settings
from minimom.db import Base, Database
from minimom.factory import tables as production_tables  # noqa: F401
from minimom.identity import tables  # noqa: F401

cfg = context.config


def migrate(connection: Connection) -> None:
    context.configure(connection=connection, target_metadata=Base.metadata, compare_type=True)
    with context.begin_transaction():
        context.run_migrations()


async def run() -> None:
    db = Database(cfg.attributes.get("settings") or Settings())
    try:
        async with db.engine.begin() as conn:
            await conn.run_sync(migrate)
    finally:
        await db.close()


if "connection" in cfg.attributes:
    migrate(cfg.attributes["connection"])
else:
    asyncio.run(run())
