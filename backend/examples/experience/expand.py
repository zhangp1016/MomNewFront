"""Extend a stopped, backed-up local training factory without resetting it."""

import argparse
import asyncio
import os
from collections import defaultdict
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory

from sqlalchemy import select, text

from minimom.db import Database
from minimom.factory.access import resolve
from minimom.factory.fields import ensure
from minimom.factory.files import allowed_files
from minimom.factory.layouts import ROOM, catalogue, current_plan, latest
from minimom.factory.tables import (
    Account,
    Area,
    Asset,
    DrawingReceipt,
    Factory,
    Line,
    MachineChannel,
    Order,
    Product,
    ProductCategory,
    Resource,
    Station,
    Task,
    Workspace,
)
from minimom.identity.tables import Membership, Person
from minimom.mdc.commission import Commission, configured_sources, local_admin, write_once
from minimom.mdc.lab import EXPANSION, REFITTED, TRAINING
from minimom.mdc.profiles import virtual_source

from .changeover import refit
from .expansion_parts import EXTRA_PARTS, SUPPLEMENT
from .factory import GAUGES, STAFF, STATIONS
from .kit import open_kit
from .parts import PRODUCTS
from .promote import fixtures, local_settings
from .supplement import Supplement

APPEARANCES = {
    "TC-03": ("PCT-M1-XZ-200-406", "SYS-TC"),
    "TC-04": ("PCT-M1-XZ-213-572", "SYS-CNC"),
    "TC-05": (None, "SYS-FLAT"),
    "VMC-04": ("PCT-VMC850", "SYS-VMC"),
    "VMC-05": (None, "SYS-GANTRY"),
    "VMC-06": (None, "SYS-VMC"),
}

# Rows run from the back wall towards the viewer. Leave more depth behind
# the middle row for the gantry. The two front-right stations share a bay
# only in the initial revision, before the VMC-04 changeover.
PLACEMENTS = {
    "A01": {
        "TC-02": (-6.2, -7.5),
        "QC-01": (6.2, -7.5),
        "TC-01": (-6.2, 0.3),
        "TC-05": (6.2, 0.3),
        "TC-03": (-6.2, 7.4),
        "TC-04": (6.2, 7.4),
    },
    "A02": {
        "VMC-06": (-6.2, -7.5),
        "VMC-05": (6.2, -7.5),
        "VMC-01": (-6.2, 0.3),
        "VMC-02": (6.2, 0.3),
        "VMC-03": (-6.2, 7.4),
        "VMC-04": (4.1, 7.4),
        "QC-02": (7.7, 7.4),
    },
}


def arrange(plan, area, stations, models):
    """Reposition a stock training scene without replacing its installed models."""
    positions = PLACEMENTS[area]
    codes = {s.id: s.code for s in stations}
    ensure(plan["room"] == ROOM and plan["fixtures"] == fixtures(area, models), "training_data_conflict")
    for pose in plan["stations"]:
        code = codes[pose["id"]]
        ensure(pose["placed"] and code in positions, "training_data_conflict")
        x, z = positions[code]
        pose.update(x=x, z=z, angle=0)
    plan["fixtures"] = fixtures(area, models, expanded=True)


class Expansion(Supplement):
    """Use the original scenario commands, approvals and audit trail in one local transaction."""

    def __init__(self, db, files):
        super().__init__(None, {}, files)
        self.db = db
        self.parts = {p.code: p for p in EXTRA_PARTS}
        self.members = {}

    async def setup(self):
        actor, self.today = await local_admin(self.db, "main", "admin")
        self.apply = Commission(self.db, actor, await self.db.get(Workspace, "main"), label="体验工厂扩充")
        for login, name, role, restricted in (*STAFF, ("admin", None, "admin", None)):
            if restricted:
                continue
            person, member = (
                await self.db.execute(
                    select(Person, Membership)
                    .select_from(Account)
                    .join(Membership, Account.membership_id == Membership.id)
                    .join(Person, Membership.person_id == Person.id)
                    .where(
                        Account.workshop_id == "main",
                        Account.login == login,
                        Person.active,
                        Membership.active,
                    )
                )
            ).one()
            scope = await resolve(self.db, member, None)
            ensure(
                (not name or name == person.name)
                and scope.roles == (role,)
                and scope.factory_wide
                and scope.stations is None,
                "training_accounts_required",
            )
            self.members[login] = (
                replace(
                    actor,
                    person_id=person.id,
                    name="体验数据 · " + (name or "工厂初始化"),
                    roles=scope.roles,
                    grants=scope.grants,
                    areas=scope.areas,
                    area_full=scope.area_full,
                    factory_wide=scope.factory_wide,
                ),
                member,
                scope,
            )
        # The two original operators are limited to their original stations.
        # Do not change their authorisations just to generate more sample jobs.
        self.members["turn"] = self.members["mill"] = self.members["admin"]

    async def write(self, actor, kind, **params):
        principal, member, scope = self.members[actor]
        self.apply.actor = replace(principal, files=await allowed_files(self.db, member, scope))
        return await self.apply(kind, **params)

    async def read(self):
        # The shared scenarios only need identifiers. Avoid repeatedly loading
        # the entire production archive, large binaries and channel history.
        items = defaultdict(list)
        for line in await self.db.scalars(
            select(Line).where(Line.workshop_id == "main").order_by(Line.position)
        ):
            items[line.order_id].append({"id": line.id})
        return {
            "orders": [{"id": key, "items": lines} for key, lines in items.items()],
            "receipts": [
                {"id": r.id, "file": {"id": r.file_id}}
                for r in await self.db.scalars(
                    select(DrawingReceipt).where(DrawingReceipt.workshop_id == "main")
                )
            ],
            "tasks": [
                {"id": t.id, "name": t.name, "batchId": t.batch_id}
                for t in await self.db.scalars(select(Task).where(Task.workshop_id == "main"))
            ],
        }

    async def equip(self):
        areas = {
            a.code: a.id
            for a in await self.db.scalars(select(Area).where(Area.factory_id == "main", Area.active))
        }
        ensure(set(areas) == {"A01", "A02"}, "training_areas_required")
        self.area_at = {}
        specs = {
            r.code: r for r in await self.db.scalars(select(Resource).where(Resource.workshop_id == "main"))
        }
        models = await catalogue(self.db, "main")
        builtins = {m.code: m.id for m in models.values() if m.builtin and m.active}
        original = {code: (kind, x, z, angle) for code, _, kind, x, z, angle, _ in STATIONS}
        for key, area in areas.items():
            local = list(
                await self.db.scalars(select(Station).where(Station.area_id == area, Station.active))
            )
            # Refuse to rearrange a customised workshop. Add the new stations and
            # move their neighbours in a single validated layout command per area.
            expected = {k: original[k] for k in PLACEMENTS[key] if k in original}
            ensure({s.code: (s.kind, s.x, s.z, s.angle) for s in local} == expected, "training_data_conflict")
            plan = current_plan(await latest(self.db, "main", area), local, models)
            arrange(plan, key, local, models)
            for code, (x, z) in PLACEMENTS[key].items():
                if code in EXPANSION:
                    plan["stations"].append(
                        dict(
                            code=code,
                            name=EXPANSION[code].profile,
                            modelId=builtins[APPEARANCES[code][1]],
                            x=x,
                            z=z,
                            angle=0,
                        )
                    )
            await self.write("admin", "layout.save", areaId=area, **plan)
        self.stations.update(
            {
                s.code: s.id
                for s in await self.db.scalars(
                    select(Station).where(Station.workshop_id == "main", Station.active)
                )
            }
        )
        sources = []
        for code, (preset, fallback) in APPEARANCES.items():
            machine = EXPANSION[code]
            area = self.area_at[code] = areas["A01" if machine.kind == "lathe" else "A02"]
            station = self.stations[code]
            if preset and preset in specs:
                spec = specs[preset]
                ensure(spec.active and spec.kind == "machine", "machine_required")
                rid = spec.id
            else:
                rid = await self.resource(
                    "MC-" + code, machine.profile, "machine", "台", "教学工位 · 协议模拟器", machine.kind
                )
                await self.write("tech", "appearance.save", resourceId=rid, modelId=builtins[fallback])
            asset = self.equipment[code] = await self.write(
                "tech",
                "asset.save",
                resourceId=rid,
                code="EQ-" + code,
                areaId=area,
                stationId=station,
                source="模拟采购",
                location=code,
            )
            self.apply.actor = self.members["admin"][0]
            sources.append(await self.apply.connect(code, station, asset))
        for index, area in enumerate((areas["A01"], areas["A02"]), 1):
            qc = f"QC-0{index}"
            for name, short in GAUGES.items():
                self.gauges[qc, name] = await self.db.scalar(
                    select(Asset.id).where(
                        Asset.area_id == area,
                        Asset.code == f"G-{short}-{index}",
                        Asset.active,
                    )
                )
        return sources

    async def extend(self):
        await self.setup()
        sources = await self.equip()
        await self.raw_stock(EXTRA_PARTS)
        categories = {
            c.name: c.id
            for c in await self.db.scalars(
                select(ProductCategory).where(ProductCategory.workshop_id == "main")
            )
        }
        await self.add_products(EXTRA_PARTS, categories)
        for part in EXTRA_PARTS:
            await self.edition(part)
        await self.run()
        return sources, self.apply.keys


async def populate(db, directory):
    await db.execute(text("BEGIN IMMEDIATE"))
    rows, keys = await configured_sources(db, directory, "main")
    names = {s.name for s in rows.values()}
    active = set(
        await db.scalars(
            select(MachineChannel.id).where(
                MachineChannel.workshop_id == "main", MachineChannel.revoked_at.is_(None)
            )
        )
    )
    ensure(active == rows.keys(), "simulation_config_conflict")
    for site in rows.values():
        expected = virtual_source(
            site.name, channel=site.channel, asset=site.asset, station=site.station, factory="main"
        )
        ensure(site.endpoint == expected.endpoint, "simulation_config_conflict")
    existing = set(await db.scalars(select(Product.code).where(Product.workshop_id == "main")))
    orders = set(await db.scalars(select(Order.number).where(Order.workshop_id == "main")))
    added = {p.code for p in EXTRA_PARTS}
    scheduled = {f"SO-{i}" for i in range(1022, 1041)}
    if names in ((TRAINING | EXPANSION).keys(), REFITTED):
        ensure(added <= existing and scheduled <= orders, "training_data_conflict")
        if names == REFITTED:
            return None
    ensure((await db.get(Factory, "main")).handoff_mode == "simple", "training_data_conflict")
    scenario = Expansion(db, open_kit(SUPPLEMENT, parts=EXTRA_PARTS))
    if names == (TRAINING | EXPANSION).keys():
        await scenario.setup()
    else:
        ensure(
            names == TRAINING.keys()
            and {p.code for p in PRODUCTS} <= existing
            and not added.intersection(existing)
            and not scheduled.intersection(orders),
            "training_data_conflict",
        )
        sources, additional_keys = await scenario.extend()
        ensure(
            set(additional_keys) == {s.channel for s in sources} and len(sources) == len(EXPANSION),
            "simulation_config_conflict",
        )
        keys.update(additional_keys)
        rows.update({s.channel: s for s in sources})
    sites = {s.name: s for s in rows.values()}
    await refit(scenario, sites, PLACEMENTS)
    old = sites["VMC-04"].channel
    del keys[old], rows[old]
    return {
        "credentials.json": keys,
        "sources.json": [s.model_dump() for s in rows.values()],
    }


async def expand(path: Path, directory: Path):
    if not await asyncio.to_thread(path.is_file) or not await asyncio.to_thread(directory.is_dir):
        raise ValueError("An existing local training database and simulator directory are required")
    database = Database(local_settings(path))
    try:
        ensure(await database.ready(), "module_not_connected")
        with TemporaryDirectory(dir=directory, prefix=".extend-") as stage:
            staged = Path(stage)
            installed = []
            try:
                async with database.transaction() as db:
                    config = await populate(db, directory)
                    if not config:
                        return False
                    for name, value in config.items():
                        write_once(staged / name, value)
                        os.link(directory / name, staged / ("previous-" + name))
                    await configured_sources(db, staged, "main")
                    for name in config:
                        os.replace(staged / name, directory / name)
                        installed.append(name)
            except BaseException:
                for name in reversed(installed):
                    os.replace(staged / ("previous-" + name), directory / name)
                raise
            return True
    finally:
        await database.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", required=True, type=Path)
    parser.add_argument("--directory", required=True, type=Path)
    args = parser.parse_args()
    changed = asyncio.run(expand(args.database, args.directory))
    print("Training factory updated: 10 active machines." if changed else "Already expanded, no changes.")
