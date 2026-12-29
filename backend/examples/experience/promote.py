"""Prepare a new, private SQLite + MDC installation from a verified local training snapshot.

This never points the service at a new database, writes into the inputs or copies
training login credentials to the main site. See the local commissioning guide.
"""

import argparse
import asyncio
import json
import os
import secrets
import sqlite3
from contextlib import closing
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory

from pydantic import SecretStr
from sqlalchemy import select, text

from minimom.config import Settings
from minimom.db import Database
from minimom.experience import APPLICATION_ID, PROFILES
from minimom.factory.accounts import encode
from minimom.factory.layouts import catalogue, current_plan, latest
from minimom.factory.monitoring import installed
from minimom.factory.tables import Account, Area, Factory, MachineChannel, Station, Workspace
from minimom.identity.tables import Membership, Person
from minimom.mdc.commission import Commission, ensure_agent, local_admin, write_once
from minimom.mdc.lab import TRAINING
from minimom.mdc.runtime import prepare
from minimom.snapshot import snapshot, validate

from .factory import STATIONS


def local_settings(path: Path):
    return Settings(
        environment="local",
        public_origin="http://localhost:8100",
        database_url=SecretStr("sqlite+aiosqlite:///" + str(path.resolve())),
        serve_ui=False,
        backup_directory=None,
        experience_directory=None,
        mdc_directory=None,
        ai_mode="off",
        ai_key=SecretStr(""),
        ai_url="",
        ai_model="",
        ai_allow_external=False,
    )


def fixtures(area, models, *, expanded=False):
    """Use the same wall clearances and central aisle as the standard 24 × 22 m scene."""
    ids = {m.code: m.id for m in models.values() if m.builtin and m.active}
    turning = area == "A01"
    # Three rows of machines need the whole front bay. Park both carts along
    # the side walls and leave the marked crossing between the rear benches.
    rear, middle, front = (-6, -0.9, 4.2) if expanded else (-3.5, 2.9, 7.8)
    bench_x, bench_z = (3, -9.8) if expanded else (2.5, -9.3)
    cart_x, cart_z = (10.5, 9.3) if expanded else (6.9, 9.1)
    positions = [
        ("RACK", "棒料货架" if turning else "板料货架", -10.5, rear, 90),
        ("RACK", "车削在制品架" if turning else "铣削在制品架", -10.5, middle, 90),
        ("RACK", "待检件货架", 10.5, rear, -90),
        ("RACK", "合格件货架", 10.5, middle, -90),
        ("BENCH", "刀具准备台", -10.5, front, 90),
        ("BENCH", "去毛刺工作台", 10.5, front, -90),
        ("BENCH", "卡爪装配台" if turning else "工装准备台", -bench_x, bench_z, 0),
        ("BENCH", "量具工作台", bench_x, bench_z, 0),
        ("CART", "上料周转车", -cart_x, cart_z, 0),
        ("CART", "下料周转车", cart_x, cart_z, 0),
    ]
    return [
        dict(id=f"{area}-{kind}-{i:02d}", name=name, modelId=ids["SYS-" + kind], x=x, z=z, angle=angle)
        for i, (kind, name, x, z, angle) in enumerate(positions, 1)
    ]


def primary_login(path: Path, head: str):
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as con:
        if con.execute("pragma application_id").fetchone()[0] != 0:
            raise ValueError("Expected the original main site, not a training database")
        validate(con, head)
        rows = con.execute(
            """SELECT p.name, a.password_hash, a.failures, a.retry_at, a.roles
               FROM accounts a JOIN memberships m ON a.membership_id=m.id JOIN people p ON p.id=m.person_id
               JOIN workshops w ON w.id=m.workshop_id
               WHERE a.login='admin' AND a.workshop_id='main' AND w.id='main'
               AND p.active AND m.active AND w.active"""
        ).fetchall()
        if (
            len(rows) != 1
            or json.loads(rows[0][-1]) != ["admin"]
            or con.execute("SELECT count(*) FROM accounts").fetchone()[0] != 1
        ):
            raise ValueError("Expected a single active local administrator in the original debug site")
        return rows[0][:-1]


async def isolate_accounts(db, original):
    if await db.scalar(text("PRAGMA application_id")) != APPLICATION_ID:
        raise ValueError("Only a marked experience database may be promoted")
    rows = (
        await db.execute(
            select(Account, Person)
            .select_from(Account)
            .join(Membership, Membership.id == Account.membership_id)
            .join(Person, Person.id == Membership.person_id)
        )
    ).all()
    if len(rows) != len(PROFILES) or {a.login for a, _ in rows} != PROFILES.keys():
        raise ValueError("Review the changed training accounts before replacing the debug site")
    for account, person in rows:
        account.last_area_id = None
        if account.login == "admin":
            person.name, account.password_hash, account.failures, account.retry_at = original
        else:
            # Retain ownership, grants, drafts and audit history. Only the main
            # administrator may issue new passwords to these staff afterwards.
            account.password_hash = await encode(SecretStr(secrets.token_urlsafe(32)))
            account.failures = account.retry_at = 0
    await db.execute(text("PRAGMA application_id=0"))
    await db.flush()


async def equip(db):
    actor, _ = await local_admin(db, "main", "admin")
    space = await db.get(Workspace, "main")
    apply = Commission(db, replace(actor, name="体验数据迁入"), space)
    if await db.scalar(select(MachineChannel.id)):
        raise ValueError("Refusing to replace configured channels")
    plant = await db.get(Factory, "main")
    if plant.name.endswith(" · 体验工厂"):
        await apply(
            "factory.save", name=plant.name.removesuffix(" · 体验工厂"), handoffMode=plant.handoff_mode
        )
    models = await catalogue(db, "main")
    areas = {a.code: a for a in await db.scalars(select(Area).where(Area.factory_id == "main", Area.active))}
    if set(areas) != {"A01", "A02"}:
        raise ValueError("Expected the two machining areas")
    stations = {
        s.code: s
        for s in await db.scalars(select(Station).where(Station.workshop_id == "main", Station.active))
    }
    if {k: s.kind for k, s in stations.items()} != {code: kind for code, _, kind, *_ in STATIONS}:
        raise ValueError("Training station list or machine type has changed")
    for code, area in sorted(areas.items()):
        local = [s for s in stations.values() if s.area_id == area.id]
        plan = current_plan(await latest(db, "main", area.id), local, models)
        plan["fixtures"] = [*plan["fixtures"], *fixtures(code, models)]
        await apply("layout.save", areaId=area.id, **plan)
    sources = []
    for name, spec in TRAINING.items():
        station = stations[name]
        asset = await installed(db, station)
        if station.kind != spec.kind or not asset or asset.code != "EQ-" + name:
            raise ValueError(f"Confirm installed machine for {name}")
        sources.append(await apply.connect(name, station.id, asset.id))
    return sources, apply.keys


def configure(directory, sources, keys):
    directory.mkdir(mode=0o700)
    prepare(directory)
    write_once(directory / "credentials.json", keys)
    write_once(directory / "sources.json", [s.model_dump() for s in sources])
    ensure_agent(directory)


def create_directory(primary: Path, experience: Path, output: Path):
    if not primary.is_file() or not experience.is_file() or primary.samefile(experience):
        raise ValueError("Two different local database backups are required")
    output.mkdir(mode=0o700, exist_ok=False)


async def stage(primary: Path, experience: Path, output: Path):
    await asyncio.to_thread(create_directory, primary, experience, output)
    with TemporaryDirectory(prefix=".staging-", dir=output) as tmp:
        candidate = Path(tmp) / "candidate.sqlite3"
        trainer = Database(local_settings(experience))
        try:
            original = await asyncio.to_thread(primary_login, primary, trainer.head)
            await asyncio.to_thread(snapshot, trainer, candidate)
        finally:
            await trainer.close()
        database = Database(local_settings(candidate))
        try:
            async with database.transaction() as db:
                await db.execute(text("BEGIN IMMEDIATE"))
                await isolate_accounts(db, original)
                sources, keys = await equip(db)
            await asyncio.to_thread(configure, output / "mdc", sources, keys)
            # Last step publishes a fully validated DB with no sessions or login tickets.
            return await asyncio.to_thread(snapshot, database, output / "minimom.sqlite3")
        finally:
            await database.close()


if __name__ == "__main__":
    os.umask(0o077)
    cli = argparse.ArgumentParser(description="从两份本地备份生成独立候选目录，不覆盖任何现有数据库。")
    cli.add_argument("--primary", type=Path, required=True, help="原调试主库的备份（单管理员）")
    cli.add_argument("--experience", type=Path, required=True, help="独立体验工厂备份")
    cli.add_argument("--output", type=Path, required=True, help="必须为尚未创建的目录")
    args = cli.parse_args()
    print(asyncio.run(stage(args.primary, args.experience, args.output)))
