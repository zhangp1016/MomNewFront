"""Create a NEW isolated copy. Never populate or replace an existing database."""

import argparse
import asyncio
import hashlib
import json
import os
import secrets
import sqlite3
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from pydantic import SecretStr

from minimom.app import create_app
from minimom.config import Settings
from minimom.experience import APPLICATION_ID, DIRECTORY, PROFILES
from minimom.release import inspect_database
from minimom.snapshot import snapshot

from .kit import open_kit
from .orders import Scenarios


def verify(path, kit):
    expected = {
        name: hashlib.sha256(raw).hexdigest() for pack in kit.values() for _, name, raw in pack.values()
    }
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        rows = db.execute("SELECT name,sha256 FROM file_revisions").fetchall()
        if len(rows) != len(expected) or dict(rows) != expected:
            raise ValueError("Training documents do not match")
        if db.execute("SELECT count(*) FROM login_sessions").fetchone()[0]:
            raise ValueError("Sessions should not be exported")
        if db.execute("PRAGMA application_id").fetchone()[0] != APPLICATION_ID:
            raise ValueError("Missing experience marker")


async def build(path, profiles, kit):
    settings = Settings(
        environment="local",
        database_url=SecretStr("sqlite+aiosqlite:///" + str(path)),
        serve_ui=False,
        public_origin="http://localhost:8100",
        ai_mode="off",
        ai_url="",
        ai_key=SecretStr(""),
        ai_model="",
        ai_allow_external=False,
        backup_directory=None,
        experience_directory=None,
        mdc_directory=None,
    )
    app = create_app(settings)
    async with app.router.lifespan_context(app):
        await app.state.database.migrate()
        async with Scenarios(app, profiles, kit) as demo:
            await demo.run()
            state = await demo.read()
            checks = await inspect_database(app.state.database)
            order = {r["orderNo"]: r for r in state["orders"]}
            for number, expected in [
                (1018, (17, 3, 0)),
                (1021, (20, 0, 0)),
                (1017, (16, 2, 0)),
                (1020, (13, 1, 1)),
            ]:
                row = order[f"SO-{number}"]
                if (row["shipped"], row["outstanding"], row["available"]) != expected:
                    raise ValueError(f"Verify delivery timeline for SO-{number}")
            if {r["stage"] for r in order.values()} != {
                "register",
                "prepare",
                "arrange",
                "production",
                "complete",
                "delivered",
            } or [d["number"] for d in state["drafts"]] != ["SO-0999"]:
                raise ValueError("Check the six board stages and private planner drafts")
            if not checks["ok"] or len(order) != 20 or len(state["cancelledOrders"]) != 1:
                raise ValueError(checks)
            return app.state.database, dict(
                checks,
                businessDate=demo.today.isoformat(),
                visibleTasks=len(state["tasks"]),
                resources=len(state["resources"]),
            )


async def install(directory=DIRECTORY):
    directory = directory.absolute()
    if await asyncio.to_thread(os.path.lexists, directory):
        raise FileExistsError(f"Directory already exists. Choose a new, empty destination: {directory}")
    directory.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    kit = open_kit()
    profiles = {k: secrets.token_urlsafe(24) for k in PROFILES}
    with TemporaryDirectory(dir=directory.parent, prefix=".prepare-experience-") as tmp:
        source = Path(tmp) / "build.sqlite3"
        db, checks = await build(source, profiles, kit)
        with closing(sqlite3.connect(source)) as con:
            con.execute(f"PRAGMA application_id={APPLICATION_ID}")
        packaged = Path(tmp) / "experience.sqlite3"
        snapshot(db, packaged)
        verify(packaged, kit)
        credentials = Path(tmp) / "profiles.json"
        credentials.touch(mode=0o600, exist_ok=False)
        credentials.write_text(json.dumps(profiles), encoding="utf-8")
        directory.mkdir(mode=0o700)
        # The application only considers a copy ready after both links exist.
        os.link(packaged, directory / packaged.name)
        os.link(credentials, directory / credentials.name)
    return checks


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, default=DIRECTORY, help="New folder for the training copy")
    args = parser.parse_args()
    try:
        print(json.dumps(asyncio.run(install(args.directory)), ensure_ascii=False))
    except FileExistsError as error:
        parser.exit(2, str(error) + "\n")
