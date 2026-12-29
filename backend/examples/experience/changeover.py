"""One offline changeover for the original, simulated two-shop teaching scenario."""

from hashlib import sha256
from pathlib import Path

from sqlalchemy import select

from minimom.factory.context import Job
from minimom.factory.fields import ensure
from minimom.factory.layouts import ROOM, catalogue, current_plan, latest
from minimom.factory.programs import PENDING
from minimom.factory.records import trace
from minimom.factory.tables import (
    AppearanceChoice,
    Area,
    Asset,
    Batch,
    FileRevision,
    MonitorCase,
    Product,
    ProgramIssue,
    Resource,
    Station,
    Task,
    Version,
)

from .expansion_parts import CHANGEOVER, REDIRECT, REVISED
from .factory import STATIONS
from .kit import open_kit
from .promote import fixtures

CONFLICT = "training_data_conflict"
LATHES = {
    "TC-03": ("cnc-slant.glb", "斜床身数控车床 · 单移门", 3.60, 2.10),
    "TC-04": ("cnc-wide.glb", "宽体数控车床 · 双移门", 4.12, 2.36),
}
# Only accept the old training floor or the aligned revision. Never straighten
# a customer's hand-edited layout as a side effect of running the example.
ORIGINAL = {
    **{code: (x, z, angle) for code, _, _, x, z, angle, _ in STATIONS},
    "TC-03": (5, 7, -10),
    "TC-04": (-5, 7, 10),
    "TC-05": (5, 3, -18),
    "VMC-04": (4.6, 7.6, 0),
    "VMC-05": (6.2, -8, 0),
    "VMC-06": (-4.6, 7.6, 0),
}


async def floor(scenario, stations, placements, *, final=False):
    db = scenario.db
    models = await catalogue(db, "main")
    areas = {
        r.code: r.id for r in await db.scalars(select(Area).where(Area.factory_id == "main", Area.active))
    }
    ensure(areas.keys() == placements.keys(), CONFLICT)
    for code, area in areas.items():
        if final and code != "A02":
            continue
        local = [s for s in stations.values() if s.active and s.area_id == area]
        plan = current_plan(await latest(db, "main", area), local, models)
        coordinates = {s.code: (s.x, s.z, s.angle) for s in local}
        target = {k: (*v, 0) for k, v in placements[code].items()}
        if final:
            del target["VMC-04"]
            target["QC-02"] = (6.2, 7.4, 0)
        ensure(plan["room"] == ROOM and all(p["placed"] for p in plan["stations"]), CONFLICT)
        ensure(coordinates.keys() == target.keys(), CONFLICT)
        if not final:
            if coordinates == target and plan["fixtures"] == fixtures(code, models, expanded=True):
                continue
            ensure(coordinates == {k: ORIGINAL[k] for k in target}, CONFLICT)
            ensure(plan["fixtures"] == fixtures(code, models), CONFLICT)
        positions = {s.id: target[s.code] for s in local}
        for item in plan["stations"]:
            item["x"], item["z"], item["angle"] = positions[item["id"]]
        plan["fixtures"] = fixtures(code, models, expanded=True)
        await scenario.write("admin", "layout.save", areaId=area, **plan)


async def update_documents(scenario):
    db = scenario.db
    originals = scenario.files
    scenario.files = open_kit(CHANGEOVER, parts=REVISED, process_only=True)
    versions = {}
    for part in REVISED:
        product = await db.scalar(
            select(Product).where(Product.workshop_id == "main", Product.code == part.code)
        )
        ensure(product and product.name == part.title and product.current_drawing == part.drawing, CONFLICT)
        (old,) = await db.scalars(select(Version).where(Version.product_id == product.id))
        ensure(
            old.state == "published"
            and old.version == "A.1"
            and not old.inspection
            and not old.requires_sign,
            CONFLICT,
        )
        files = {
            f.name: f for f in await db.scalars(select(FileRevision).where(FileRevision.id.in_(old.file_ids)))
        }
        retained = {}
        for key, (kind, name, raw) in originals[part.key].items():
            doc = files.get(name)
            ensure(doc and doc.kind == kind and doc.sha256 == sha256(raw).hexdigest(), CONFLICT)
            if key in ("drawing", "image", "model"):
                retained[key] = doc.id
        ensure(len(old.file_ids) == len(originals[part.key]), CONFLICT)
        scenario.products[part.code] = product.id
        scenario.materials[part.code] = await db.scalar(
            select(Resource.id).where(Resource.workshop_id == "main", Resource.code == "RM-" + part.code)
        )
        await scenario.edition(part, retained=retained)
        new = await db.get(Version, scenario.versions[part.key])
        for before, after in zip(old.operations, new.operations, strict=True):
            # Only the station, operation/revision identifiers and controlled files may change.
            for key in ("name", "code", "requiredTypes"):
                ensure(before[key] == after[key], CONFLICT)
            for a, b in zip(before["requirements"], after["requirements"], strict=True):
                ensure({**a, "id": b["id"]} == b, CONFLICT)
            target = (
                scenario.stations[REDIRECT[part.code]]
                if before["stationId"] == scenario.stations["VMC-04"]
                else before["stationId"]
            )
            ensure(target == after["stationId"], CONFLICT)
        versions[old.id] = (new, REDIRECT[part.code])
    return versions


async def transfer(scenario, versions):
    db = scenario.db
    source = scenario.stations["VMC-04"]
    work = (
        await db.execute(
            select(Task, Batch)
            .join(Batch, Task.batch_id == Batch.id)
            .where(Task.station_id == source, Task.state != "completed")
            .order_by(Batch.number)
        )
    ).all()
    # Rework numbers include a workspace revision, so identify the exact parent lot.
    origin = await db.scalar(
        select(Batch.id).where(Batch.workshop_id == "main", Batch.number == "MO-1025-01")
    )
    ensure(origin and len(work) == 4, CONFLICT)
    expected = {
        "MO-1036-01": ("VMC-01", 24, 0, "running", 15),
        "MO-1038-01": ("VMC-03", 20, 1, "waiting", 0),
        "MO-1025-02": ("VMC-03", 1, 1, "waiting", 0),
        "rework": ("VMC-03", 2, 1, "ready", 0),
    }
    ensure(
        not await db.scalar(
            select(Task.id).where(
                Task.station_id == scenario.stations["VMC-01"], Task.state.in_(("running", "blocked"))
            )
        ),
        "station_busy",
    )
    ensure(
        not await db.scalar(
            select(ProgramIssue.id).where(
                ProgramIssue.station_id == source, ProgramIssue.state.in_((*PENDING, "different"))
            )
        ),
        "program_pending",
    )
    ensure(
        not await db.scalar(
            select(MonitorCase.id).where(MonitorCase.station_id == source, MonitorCase.state != "closed")
        ),
        CONFLICT,
    )
    for moved, batch in work:
        ensure(batch.version_id in versions and not batch.frozen and not batch.technical_hold, CONFLICT)
        new, code = versions[batch.version_id]
        key = "rework" if batch.purpose == "rework" and batch.origin_id == origin else batch.number
        ensure(
            expected.pop(key, None) == (code, batch.quantity, moved.sequence, moved.state, moved.done),
            CONFLICT,
        )
        old = await db.get(Version, batch.version_id)
        tasks = list(await db.scalars(select(Task).where(Task.batch_id == batch.id)))
        for task in tasks:
            op = old.operations[task.sequence]
            ensure(task.operation_id == op["id"] and task.station_id == op["stationId"], CONFLICT)
            if task != moved or not moved.done:
                ensure(
                    task.state in ("ready", "waiting") and not task.done and not task.operator_id, CONFLICT
                )
        note = (
            f"VMC-04 停用，{moved.name}转 {code}。"
            f"原工位已报 {moved.done}/{batch.quantity} 件，余 {batch.quantity - moved.done} 件"
        )
        if moved.state == "running":
            await scenario.write(
                "admin", "task.act", id=moved.id, action="block", note=note + "，转机后待核对装夹与程序"
            )
        await scenario.write("admin", "batch.technical", id=batch.id, action="hold", note=note)
        # The normal change-version command replaces unstarted task IDs. Here
        # the training lots include issued material and a rework split. Rebind
        # only the checked, unfinished operations and retain the original ledger.
        batch.version_id = new.id
        for task in tasks:
            op = new.operations[task.sequence]
            task.operation_id = op["id"]
            task.station_id = op["stationId"]
            for req, new_req in zip(task.requirements, op["requirements"], strict=True):
                ensure(req["resourceId"] == new_req["resourceId"], CONFLICT)
            task.requirements = [
                {**req, "id": new_req["id"]}
                for req, new_req in zip(task.requirements, op["requirements"], strict=True)
            ]
        await db.flush()
        await scenario.write(
            "admin", "batch.technical", id=batch.id, action="release", note=f"A.1 → A.2 · {note}"
        )
        trace(
            Job(db, scenario.apply.actor, scenario.apply.space.revision),
            batch,
            "change",
            batch.quantity,
            f"A.1 → A.2 · {note}",
            moved,
            detail=dict(
                fromStationId=source,
                toStationId=moved.station_id,
                fromVersionId=old.id,
                toVersionId=new.id,
                reported=moved.done,
                fromOperationId=old.operations[moved.sequence]["id"],
                toOperationId=moved.operation_id,
            ),
        )
        await db.flush()


async def refit(scenario, sites, placements):
    """Apply only to the unmodified expansion and its own simulated channels."""
    db = scenario.db
    scenario.apply.label = "体验工厂 · 更换车床外观与铣削转序"
    stations = {
        s.code: s
        for s in await db.scalars(select(Station).where(Station.workshop_id == "main", Station.active))
    }
    scenario.stations = {code: s.id for code, s in stations.items()}
    for code, site in sites.items():
        asset = await db.get(Asset, site.asset)
        ensure(
            site.simulated
            and asset
            and asset.active
            and asset.code == "EQ-" + code
            and site.station == asset.station_id == scenario.stations.get(code),
            CONFLICT,
        )
    await floor(scenario, stations, placements)
    versions = await update_documents(scenario)
    await transfer(scenario, versions)

    machine = await db.get(Asset, sites["VMC-04"].asset)
    station = stations["VMC-04"]
    # Uninstallation revokes the read channel. Samples, matched program
    # returns, work already completed here and the old layout remain intact.
    await scenario.write(
        "admin",
        "asset.save",
        id=machine.id,
        resourceId=machine.resource_id,
        code=machine.code,
        areaId=machine.area_id,
        source=machine.source,
        location="停用封存",
        stationId=None,
        active=False,
    )
    await scenario.write(
        "admin",
        "station.save",
        id=station.id,
        areaId=station.area_id,
        code=station.code,
        name=station.name,
        type=station.kind,
        x=station.x,
        z=station.z,
        angle=station.angle,
        active=False,
    )
    await floor(scenario, stations, placements, final=True)
    for code, (name, title, width, depth) in LATHES.items():
        asset = await db.get(Asset, sites[code].asset)
        ensure(
            not await db.scalar(select(AppearanceChoice.id).where(AppearanceChoice.asset_id == asset.id)),
            CONFLICT,
        )
        data = Path(__file__).with_name(name).read_bytes()
        await scenario.write(
            "admin",
            "appearance.upload",
            resourceId=asset.resource_id,
            assetId=asset.id,
            type="lathe",
            name=title,
            width=width,
            depth=depth,
            version="CNC-1",
            fileName=name,
            fileSize=len(data),
            content=data,
        )
