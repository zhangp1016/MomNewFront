"""Local commissioning through the same domain actions as the workshop. Never modify an existing area."""

import asyncio
import hashlib
import json
import os
from dataclasses import replace
from datetime import datetime, timedelta
from pathlib import Path
from uuid import uuid4
from zoneinfo import ZoneInfo

from sqlalchemy import select, text

from ..config import BACKEND
from ..db import Database
from ..factory.access import resolve
from ..factory.commands import Download, Envelope, ModelUpload, Upload
from ..factory.context import Job
from ..factory.fields import ensure
from ..factory.tables import Account, Area, Change, Line, MachineChannel, SceneModel, Task, Workspace
from ..identity.service import Actor
from ..identity.tables import Membership, Person, Workshop
from .lab import EXPANSION, REFITTED, STANDALONE, TRAINING
from .profiles import PROTOCOLS, registry, virtual_source
from .runtime import prepare


async def local_admin(db, factory, login):
    result = (
        await db.execute(
            select(Person, Workshop, Membership)
            .select_from(Membership)
            .join(Person, Membership.person_id == Person.id)
            .join(Workshop, Membership.workshop_id == Workshop.id)
            .join(Account, Account.membership_id == Membership.id)
            .where(
                Account.workshop_id == factory,
                Account.login == login,
                Person.active,
                Workshop.active,
                Membership.active,
            )
        )
    ).one_or_none()
    ensure(result, "admin_required")
    person, shop, member = result
    scope = await resolve(db, member, None)
    ensure(scope.roles == ("admin",) and scope.factory_wide and scope.stations is None, "admin_required")
    today = datetime.now(ZoneInfo(shop.timezone)).date()
    return Actor(
        person.id,
        "模拟车间初始化",
        factory,
        shop.name,
        shop.timezone,
        today.isoformat(),
        scope.grants,
        None,
        frozenset(),
        None,
        scope.areas,
        True,
        True,
        scope.roles,
    ), today


class Commission:
    """Apply local setup commands, keeping binary data and keys out of the audit trail."""

    def __init__(self, db, actor, space, *, label="模拟联调"):
        self.db, self.actor, self.space = db, actor, space
        self.label = label
        self.keys = {}

    async def __call__(self, kind, **fields):
        db, actor, space = self.db, self.actor, self.space
        factory = actor.workshop_id
        nonce = uuid4().hex
        envelope = {
            "appearance.upload": ModelUpload,
            "model.upload": ModelUpload,
            "drawing.upload": Upload,
            "file.upload": Upload,
            "program.return": Upload,
            "program.take": Download,
        }.get(kind, Envelope)
        msg = envelope.model_validate(
            dict(revision=space.revision, nonce=nonce, command={"kind": kind, **fields})
        )
        action = msg.command
        actor.require(action.right, factory)
        space.revision += 1
        entity, description = await action.execute(Job(db, actor, space.revision))
        digest = hashlib.sha256(action.model_dump_json().encode())
        if isinstance(msg, ModelUpload):
            digest.update(action.content)
        db.add(
            Change(
                workshop_id=factory,
                revision=space.revision,
                nonce=nonce,
                fingerprint=digest.hexdigest(),
                actor_id=actor.person_id,
                actor_name=actor.name,
                action=kind,
                entity_id=entity,
                description=(self.label + " · " + description)[:400],
                request_id=("setup-" if isinstance(msg, ModelUpload) or self.label != "模拟联调" else "lab-")
                + nonce,
            )
        )
        if kind == "device.open":
            self.keys[entity] = action._key
        await db.flush()
        return entity

    async def connect(self, name, station, asset):
        source = virtual_source(
            name, channel="initial", asset=asset, station=station, factory=self.actor.workshop_id
        )
        channel = await self(
            "device.open",
            assetId=asset,
            stationId=station,
            source="模拟采集 · " + PROTOCOLS[source.protocol],
            serial=name,
            controller=source.profile,
            staleSeconds=5,
        )
        return source.model_copy(update={"channel": channel})


async def seed(db, factory, login):
    if db.get_bind().dialect.name == "sqlite":
        await db.execute(text("BEGIN IMMEDIATE"))
    space = await db.scalar(select(Workspace).where(Workspace.workshop_id == factory).with_for_update())
    ensure(space, "factory_required")
    actor, today = await local_admin(db, factory, login)
    existing = await db.scalar(select(Area.id).where(Area.factory_id == factory, Area.code == "SIM-MDC"))
    ensure(not existing, "simulation_area_exists")
    sources = []
    apply = Commission(db, actor, space)

    area = await apply("area.save", code="SIM-MDC", name="模拟车间", type="machining")
    apply.actor = replace(actor, areas=(*actor.areas, area))
    routes = []
    for index, (x, z, angle, model, machine, part, op) in enumerate(
        (
            (-5, 3, 20, "VMC", "立式加工中心", "液压阀块", "型腔精铣"),
            (-5, -4, 20, "GANTRY", "龙门加工中心", "模具底板", "轮廓加工"),
            (5, 1, -15, "CNC", "数控车床", "传动轴", "外圆车削"),
        ),
        1,
    ):
        tag = f"SIM-{index:02d}"
        station = await apply(
            "station.save",
            areaId=area,
            name=machine,
            code=tag,
            type="lathe" if index == 3 else "mill",
            x=x,
            z=z,
            angle=angle,
        )
        spec = await apply(
            "resource.save",
            code=f"SIM-M-{index:02d}",
            name=machine + "（模拟）",
            type="machine",
            unit="台",
            stationType="lathe" if index == 3 else "mill",
        )
        scene = await db.scalar(
            select(SceneModel).where(
                SceneModel.workshop_id == factory,
                SceneModel.builtin,
                SceneModel.active,
                SceneModel.code == "SYS-" + model,
            )
        )
        ensure(scene, "scene_unavailable")
        await apply("appearance.save", resourceId=spec, modelId=scene.id)
        asset = await apply(
            "asset.save",
            resourceId=spec,
            code=f"SIM-EQ-{index:02d}",
            source="协议模拟器",
            location="模拟车间",
            stationId=station,
        )
        sources.append(await apply.connect(tag, station, asset))
        product = await apply(
            "product.save",
            name=part + "（模拟）",
            code=f"SIM-P-{index:02d}",
            category="试制件",
            material=("45 钢" if index != 1 else "铝合金"),
            customer="模拟客户",
            drawingNo="LAB-" + tag,
        )
        version = await apply(
            "version.save",
            productId=product,
            version="V1",
            drawing="A",
            operations=[dict(stationId=station, name=op)],
        )
        for step in ("submit", "approve", "publish"):
            await apply("version.decide", id=version, action=step, note="模拟联调专用")
        routes.append((product, version))

    order = await apply(
        "order.create",
        number="SIM-MO-001",
        customer="模拟客户",
        note="模拟联调 · 设备计数不会自动报工",
        due=(today + timedelta(days=14)).isoformat(),
        items=[dict(productId=p, quantity=240) for p, _ in routes],
    )
    for i, (product, version) in enumerate(routes, 1):
        line = await db.scalar(select(Line).where(Line.order_id == order, Line.product_id == product))
        batch = await apply(
            "batch.dispatch", lineId=line.id, versionId=version, number=f"SIM-B-{i:02d}", quantity=240
        )
        task = await db.scalar(select(Task).where(Task.batch_id == batch))
        await apply("task.act", id=task.id, action="claim", note="模拟生产")
    return sources, apply.keys


def write_once(path, values):
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(fd, "w", encoding="utf8") as f:
        json.dump(values, f, ensure_ascii=False, indent=2)
        f.flush()
        os.fsync(f.fileno())


def ensure_agent(directory: Path):
    """Provision missing local agent templates only. A restart must retain a commissioned device."""
    names = [
        s.name
        for s in registry(directory, partial=True).values()
        if s.protocol == "mtconnect" and s.simulated and s.device == s.name
    ]
    ensure(len(names) == 1, "simulation_config_conflict")
    name = names[0]
    agent = directory / "mtconnect"
    agent.mkdir(mode=0o700, exist_ok=True)
    files = ["Devices.xml", "agent.cfg"]
    if any((agent / f).exists() for f in files):
        ensure(
            all((agent / f).is_file() and name in (agent / f).read_text() for f in files),
            "simulation_config_conflict",
        )
        return False

    for filename in files:
        template = (BACKEND / "examples" / "mtconnect" / filename).read_text()
        if name != "SIM-02":
            template = (
                template.replace("SIM-02", name)
                .replace("SIM-EQ-02", "EQ-" + name)
                .replace("sim02", name.lower().replace("-", ""))
            )
        dest = agent / filename
        dest.touch(mode=0o600, exist_ok=False)
        dest.write_text(template)
    return True


async def configured_sources(db, directory, factory):
    rows = registry(directory)
    keys = json.loads((directory / "credentials.json").read_text())
    ensure(
        {site.name for site in rows.values()}
        in (STANDALONE.keys(), TRAINING.keys(), (TRAINING | EXPANSION).keys(), REFITTED)
        and set(keys) == rows.keys(),
        "simulation_config_conflict",
    )
    for site in rows.values():
        channel = await db.get(MachineChannel, site.channel)
        ensure(
            site.simulated
            and site.factory == factory
            and channel
            and site.matches(channel)
            and hashlib.sha256(keys[site.channel].encode()).hexdigest() == channel.token_hash,
            "simulation_config_conflict",
        )
    return rows, keys


async def commission(settings, directory: Path, factory, login):
    ensure(settings.environment == "local", "local_only")
    await asyncio.to_thread(directory.mkdir, parents=True, exist_ok=True, mode=0o700)
    database = Database(settings)
    try:
        ensure(await database.ready(), "module_not_connected")
        prepare(directory)
        async with database.transaction() as db:
            if (directory / "sources.json").exists():
                await configured_sources(db, directory, factory)
                return False
            sites, keys = await seed(db, factory, login)
            write_once(directory / "credentials.json", keys)
            write_once(directory / "sources.json", [s.model_dump() for s in sites])
            return True
    finally:
        await database.close()
