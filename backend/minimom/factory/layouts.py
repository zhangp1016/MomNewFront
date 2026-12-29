"""Layout edits and explicit device installations share one transaction and revision."""

import math
from typing import Annotated, Literal

from pydantic import Field
from sqlalchemy import func, select
from sqlalchemy.orm import undefer

from .areas import area_for
from .context import Action, Job, iso
from .fields import Code, Id, Input, Name, StationKind, ensure
from .tables import (
    AppearanceChoice,
    FileRevision,
    LayoutRevision,
    Resource,
    ResourceModel,
    SceneModel,
    Station,
)

MACHINES = {"mill", "lathe", "drill", "qc", "manual"}
ROOM = {"width": 24, "depth": 22, "walls": ["left", "back", "right"], "markings": True}
Dimension = Annotated[float, Field(ge=0.3, le=12, allow_inf_nan=False)]
FloorSize = Annotated[float, Field(ge=8, le=80, allow_inf_nan=False)]
Coordinate = Annotated[float, Field(ge=-40, le=40, allow_inf_nan=False)]
Kind = Literal["mill", "lathe", "drill", "qc", "rack", "bench", "cart"]


async def revisions(db, factory, area_ids, limit=1):
    if not area_ids:
        return []
    rank = func.row_number().over(
        partition_by=LayoutRevision.area_id, order_by=LayoutRevision.revision.desc()
    )
    rows = (
        select(LayoutRevision.id, rank.label("n"))
        .where(LayoutRevision.workshop_id == factory, LayoutRevision.area_id.in_(area_ids))
        .subquery()
    )
    return list(
        await db.scalars(
            select(LayoutRevision)
            .join(rows, LayoutRevision.id == rows.c.id)
            .where(rows.c.n <= limit)
            .order_by(LayoutRevision.revision.desc())
        )
    )


async def latest(db, factory, area):
    rows = await revisions(db, factory, [area])
    return rows[0].plan if rows else None


def layout_items(plan):
    return [*plan["stations"], *plan["fixtures"]]


async def in_layout(job, model_id):
    from .tables import Area

    ids = list(await job.db.scalars(select(Area.id).where(Area.factory_id == job.shop)))
    plans = await revisions(job.db, job.shop, ids)
    models = await catalogue(job.db, job.shop)
    stations = list(
        await job.db.scalars(select(Station).where(Station.workshop_id == job.shop, Station.active))
    )
    for revision in plans:
        current = current_plan(revision.plan, [s for s in stations if s.area_id == revision.area_id], models)
        if any(item["modelId"] == model_id and item.get("placed", True) for item in layout_items(current)):
            return True
    return False


class SaveSceneModel(Action):
    right = "resources.edit"
    kind: Literal["scene.model"]
    code: Code
    name: Name
    type: Kind
    width: Dimension
    depth: Dimension
    sourceId: Id | None = None

    async def execute(self, job: Job):
        # Scene templates are shared across the factory. A workshop-only editor
        # must not publish a private file or change other workshops' libraries.
        ensure(job.actor.factory_wide and job.actor.area_id is None, "factory_required", 403)
        if self.sourceId:
            job.require("models.read")
            job.require("documents.download")
            model = await job.get(ResourceModel, self.sourceId)
            resource = await job.get(Resource, model.resource_id)
            ensure(
                resource.active and model.purpose == "display" and model.validation != "revoked",
                "scene_source",
            )
            ensure(job.actor.can_view_file(model.file_id), "access_denied", 403)
            file = await job.db.scalar(
                select(FileRevision)
                .options(undefer(FileRevision.content))
                .where(FileRevision.id == model.file_id, FileRevision.workshop_id == job.shop)
            )
            ensure(file and file.kind == "model" and file.name.lower().endswith(".glb"), "scene_source")
            validate_glb(file.content)
        model = await job.put(
            SceneModel(
                workshop_id=job.shop,
                code=self.code,
                name=self.name,
                kind=self.type,
                width=self.width,
                depth=self.depth,
                source_id=self.sourceId,
            )
        )
        return model.id, f"登记车间模型 {model.code} · {model.name}"


def validate_glb(content):
    """Accept only self-contained GLB v2. The viewer additionally blocks network loads."""
    import json
    import struct

    ensure(28 < len(content) <= 10 * 1024 * 1024 and content[:4] == b"glTF", "scene_source")
    version, size, length, chunk = struct.unpack_from("<4I", content, 4)
    ensure(
        version == 2
        and size == len(content)
        and 20 + length + 8 <= size
        and chunk == 0x4E4F534A
        and length % 4 == 0
        and length <= 2_000_000,
        "scene_source",
    )
    binary, kind = struct.unpack_from("<2I", content, 20 + length)
    ensure(
        kind == 0x004E4942 and binary > 0 and binary % 4 == 0 and 28 + length + binary == size, "scene_source"
    )
    try:
        data = json.loads(content[20 : 20 + length].decode("utf8"))
        ensure(
            isinstance(data, dict)
            and data["asset"]["version"] == "2.0"
            and all(
                isinstance(data[key], list) and data[key]
                for key in ("scenes", "nodes", "meshes", "accessors", "bufferViews", "buffers")
            )
            and 0 <= data.get("scene", 0) < len(data["scenes"]),
            "scene_source",
        )
        ensure(
            len(data["buffers"]) == 1
            and "uri" not in data["buffers"][0]
            and binary - 3 <= data["buffers"][0]["byteLength"] <= binary
            and all(
                view["buffer"] == 0
                and view.get("byteOffset", 0) >= 0
                and view["byteLength"] > 0
                and view.get("byteOffset", 0) + view["byteLength"] <= binary
                for view in data["bufferViews"]
            )
            and all(
                "uri" not in image and 0 <= image["bufferView"] < len(data["bufferViews"])
                for image in data.get("images", [])
            ),
            "scene_source",
        )
        ensure(
            len(data.get("nodes", [])) <= 2500
            and all(type(a["count"]) is int and a["count"] > 0 for a in data["accessors"])
            and sum(a["count"] for a in data["accessors"]) <= 4_000_000,
            "scene_source",
        )
        validate_meshes(data)
    except (TypeError, KeyError, IndexError, ValueError, RecursionError, AttributeError):
        ensure(False, "scene_source")


def validate_meshes(data):
    """Reject cycles, missing geometry and oversized instanced scenes before publication."""

    def item(collection, key):
        ensure(type(key) is int and 0 <= key < len(collection), "scene_source")
        return collection[key]

    weights = []
    for mesh in data["meshes"]:
        weight = 0
        for prim in mesh["primitives"]:
            accessor = item(data["accessors"], prim["attributes"]["POSITION"])
            ensure(accessor["type"] == "VEC3" and accessor["count"] >= 3, "scene_source")
            view = item(data["bufferViews"], accessor["bufferView"])
            width = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5126: 4}[accessor["componentType"]] * 3
            stride = view.get("byteStride", width)
            offset = accessor.get("byteOffset", 0)
            ensure(
                stride >= width
                and offset >= 0
                and offset + (accessor["count"] - 1) * stride + width <= view["byteLength"],
                "scene_source",
            )
            if prim.get("mode", 4) in (4, 5, 6):
                weight += accessor["count"]
        weights.append(weight)
    remaining = 4_000_000
    visits = 0
    for index, scene in enumerate(data["scenes"]):
        seen = set()
        stack = [(key, 0) for key in scene.get("nodes", [])]
        geometry = 0
        while stack:
            key, depth = stack.pop()
            node = item(data["nodes"], key)
            visits += 1
            ensure(depth < 96 and key not in seen and visits <= 10000, "scene_source")
            seen.add(key)
            if "mesh" in node:
                geometry += item(weights, node["mesh"])
            stack.extend((child, depth + 1) for child in node.get("children", []))
        if index == data.get("scene", 0):
            ensure(geometry, "scene_source")
        remaining -= geometry
        ensure(remaining >= 0, "scene_source")


async def editable_preset(job, mid):
    job.require("models.read")
    ensure(job.actor.factory_wide and job.actor.area_id is None, "factory_required", 403)
    preset = await job.get(SceneModel, mid)
    ensure(preset.builtin and preset.active and preset.kind != "manual", "scene_default")
    return preset


class PresetVisibility(Action):
    """Catalogue visibility never deactivates an installed or referenced template."""

    right = "resources.edit"
    kind: Literal["scene.visibility"]
    id: Id
    hidden: bool

    async def execute(self, job: Job):
        preset = await editable_preset(job, self.id)
        ensure(preset.hidden != self.hidden, "invalid_state")
        preset.hidden = self.hidden
        return preset.id, f"系统预置 {preset.code} · " + ("从选用列表隐藏" if self.hidden else "恢复选用")


class CopyPreset(Action):
    right = "resources.edit"
    kind: Literal["scene.copy"]
    id: Id
    code: Code
    name: Name
    width: Dimension
    depth: Dimension

    async def execute(self, job: Job):
        preset = await editable_preset(job, self.id)
        copy = await job.put(
            SceneModel(
                workshop_id=job.shop,
                code=self.code,
                name=self.name,
                kind=preset.kind,
                template_id=preset.id,
                shape=preset.shape,
                front=preset.front,
                width=self.width,
                depth=self.depth,
            )
        )
        return copy.id, f"创建企业外观 {copy.code} · 基于 {preset.code}"


class SceneStatus(Action):
    right = "resources.edit"
    kind: Literal["scene.status"]
    id: Id
    active: bool

    async def execute(self, job: Job):
        ensure(job.actor.factory_wide and job.actor.area_id is None, "factory_required", 403)
        model = await job.get(SceneModel, self.id)
        # Older releases allowed facilities to be disabled. Permit recovery only.
        ensure(not model.builtin or (self.active and model.kind not in MACHINES), "scene_default")
        ensure(model.active != self.active, "invalid_state")
        if not self.active:
            from .appearances import selected

            ensure(not await selected(job, model.id), "appearance_in_use")
            ensure(not await in_layout(job, model.id), "scene_in_use")
        for source_id in (model.source_id, model.detail_source_id):
            if not self.active or not source_id:
                continue
            source = await job.get(ResourceModel, source_id)
            ensure(
                source.validation != "revoked" and (await job.get(Resource, source.resource_id)).active,
                "scene_source",
            )
        model.active = self.active
        return model.id, ("启用" if self.active else "停用") + f"车间模型 {model.code}"


class Position(Input):
    x: Coordinate
    z: Coordinate
    angle: Annotated[int, Field(ge=-360, le=360)]
    modelId: Id


class StationPosition(Position):
    id: Id | None = None
    code: Code | None = None
    name: Name | None = None
    placed: bool = True
    # Command only. Never include an installation request in layout history.
    installAssetId: Id | None = None
    confirmStationType: StationKind | None = None
    confirmEquipmentTypeId: Id | None = None
    stationProfileId: Id | None = None
    reserved: bool = False


class Fixture(Position):
    id: Id
    name: Name


class Room(Input):
    width: FloorSize
    depth: FloorSize
    walls: Annotated[list[Literal["left", "back", "right"]], Field(max_length=3)]
    markings: bool


def footprint(item, model):
    angle = math.radians(item["angle"])
    c, s = math.cos(angle), math.sin(angle)
    return item["x"], item["z"], ((c, -s, model.width / 2), (s, c, model.depth / 2)), model.kind in MACHINES


def radius(axes, dx, dz):
    return sum(abs(x * dx + z * dz) * length for x, z, length in axes)


def overlaps(a, b):
    x, z, axes, station = a
    u, v, other, device = b
    if station and device and (x - u) ** 2 + (z - v) ** 2 < 4 - 1e-7:
        return True
    return all(
        abs((x - u) * dx + (z - v) * dz) < radius(axes, dx, dz) + radius(other, dx, dz) - 1e-7
        for dx, dz, _ in axes + other
    )


def validate_positions(plan, models):
    room = plan["room"]
    placed = []
    for item in layout_items(plan):
        if not item.get("placed", True):
            continue
        model = models.get(item["modelId"])
        ensure(model and model.active, "scene_unavailable")
        box = footprint(item, model)
        x, z, axes, _ = box
        ensure(
            abs(x) + radius(axes, 1, 0) <= room["width"] / 2 + 1e-7
            and abs(z) + radius(axes, 0, 1) <= room["depth"] / 2 + 1e-7,
            "layout_outside",
        )
        ensure(not any(overlaps(box, other) for other in placed), "layout_overlap")
        placed.append(box)


async def catalogue(db, factory):
    return {
        m.id: m
        for m in await db.scalars(
            select(SceneModel)
            .where(SceneModel.workshop_id == factory)
            .order_by(SceneModel.shape.is_not(None), SceneModel.code)
        )
    }


def standard_models(models):
    return {m.kind: m.id for m in models.values() if m.builtin and (not m.shape or m.shape == m.kind)}


def current_plan(plan, stations, models):
    # A station may have been created, renamed, disabled or retyped from the ledger
    # since the last layout revision. Its business record always takes precedence.
    defaults = standard_models(models)
    saved = {s["id"]: s for s in plan["stations"]} if plan else {}
    positions = []
    for station in sorted(stations, key=lambda row: row.code):
        if not station.active:
            continue
        prior = saved.get(station.id, {})
        model = models.get(prior.get("modelId"))
        mid = model.id if model and model.active and model.kind == station.kind else defaults[station.kind]
        positions.append(
            dict(
                id=station.id,
                modelId=mid,
                placed=prior.get("placed", True),
                x=station.x,
                z=station.z,
                angle=station.angle,
                **(
                    {"reserved": True}
                    if prior.get("reserved") and station.kind not in ("qc", "manual")
                    else {}
                ),
            )
        )
    return {
        "room": plan["room"] if plan else ROOM,
        "stations": positions,
        "fixtures": plan["fixtures"] if plan else [],
    }


async def check_station_plan(job, area_id):
    plan = await latest(job.db, job.shop, area_id)
    if not plan:
        return
    models = await catalogue(job.db, job.shop)
    stations = await job.db.scalars(select(Station).where(Station.area_id == area_id))
    validate_positions(current_plan(plan, stations, models), models)


class SaveLayout(Action):
    right = "layout.edit"
    kind: Literal["layout.save"]
    areaId: Id
    room: Room
    stations: Annotated[list[StationPosition], Field(max_length=200)]
    fixtures: Annotated[list[Fixture], Field(max_length=150)]

    async def execute(self, job: Job):
        area = await area_for(job, self.areaId)
        ensure(job.actor.area_full, "station_denied", 403)
        models = await catalogue(job.db, job.shop)
        active = {
            s.id: s
            for s in await job.db.scalars(
                select(Station).where(
                    Station.workshop_id == job.shop, Station.area_id == area.id, Station.active
                )
            )
        }
        ids = [s.id for s in self.stations if s.id is not None]
        ensure(len(ids) == len(set(ids)) and set(ids) == set(active), "layout_stations")
        ensure(len(self.fixtures) == len({f.id for f in self.fixtures}), "layout_duplicate")
        ensure(len(set(self.room.walls)) == len(self.room.walls), "invalid_state")
        from .appearances import check_pinned
        from .installation_types import catalog, find, profile_id
        from .resources import install_from_layout

        await check_pinned(job, area.id, active, self.stations, models)
        # A restricted layout editor can retain a visible placement, but must not introduce a
        # private display model belonging to a specification outside their current catalogue.
        previous = await latest(job.db, job.shop, area.id)
        if job.actor.stations is not None:
            retained = {i["modelId"] for i in layout_items(previous)} if previous else set()
            for mid in {i.modelId for i in [*self.stations, *self.fixtures]} - retained:
                scene = models.get(mid)
                if scene and scene.source_id:
                    job.require("models.read")
                    await job.get(ResourceModel, scene.source_id)
        entries, placements = [], []
        types = await catalog(job)
        reserved = {s["id"] for s in previous["stations"] if s.get("reserved")} if previous else set()
        for pose in self.stations:
            model = models.get(pose.modelId)
            ensure(model and model.active and model.kind in MACHINES, "scene_unavailable")
            if pose.id:
                station = active[pose.id]
                ensure(
                    (station.kind == model.kind or pose.installAssetId)
                    and pose.code is None
                    and pose.name is None
                    and (not pose.stationProfileId or pose.stationProfileId == profile_id(station)),
                    "layout_stations",
                )
            else:
                ensure(pose.code and pose.name and pose.placed, "layout_stations")
                profile = find(types["stations"], pose.stationProfileId or model.kind)
                ensure(pose.installAssetId or profile["family"] == model.kind, "station_type_mismatch")
                station = Station(
                    workshop_id=job.shop,
                    area_id=area.id,
                    kind=model.kind,
                    profile_id=profile["id"],
                    creation_source="equipment" if pose.installAssetId else "independent",
                    code=pose.code,
                    name=pose.name,
                    active=True,
                )
            if pose.placed:
                station.x, station.z, station.angle = pose.x, pose.z, pose.angle
            if not pose.id:
                await job.put(station)
            ensure(
                not (pose.confirmStationType or pose.confirmEquipmentTypeId) or pose.installAssetId,
                "invalid_station_type",
                422,
            )
            if pose.installAssetId:
                ensure(pose.placed, "layout_stations")
                placements.append(
                    (
                        station,
                        pose.installAssetId,
                        model,
                        pose.confirmStationType,
                        pose.confirmEquipmentTypeId,
                    )
                )
            vacant = station.id in reserved if pose.id else pose.reserved
            if vacant and not pose.installAssetId:
                ensure(not model.source_id, "layout_asset_appearance")
                vacant = station.kind not in ("qc", "manual")
            entries.append(
                dict(
                    id=station.id,
                    code=station.code,
                    modelId=model.id,
                    placed=pose.placed,
                    x=station.x,
                    z=station.z,
                    angle=station.angle,
                    **({"reserved": True} if vacant and not pose.installAssetId else {}),
                )
            )
        existing = {item["id"]: item["modelId"] for item in previous["fixtures"]} if previous else {}
        for f in self.fixtures:
            model = models.get(f.modelId)
            ensure(model and model.active and model.kind not in MACHINES, "scene_unavailable")
            ensure(not model.hidden or existing.get(f.id) == model.id, "preset_hidden")
        plan = {
            "room": self.room.model_dump(),
            "stations": entries,
            "fixtures": [f.model_dump() for f in self.fixtures],
        }
        validate_positions(plan, models)
        await install_from_layout(job, area, placements, models)
        job.db.add(
            LayoutRevision(
                workshop_id=job.shop, area_id=area.id, revision=job.revision, actor=job.actor.name, plan=plan
            )
        )
        count = sum(s.placed for s in self.stations)
        installed = f" · 安装 {len(placements)} 台设备" if placements else ""
        return area.id, f"{area.name} · 保存布局 · {count} 个工位 · {len(self.fixtures)} 个设施{installed}"


async def legacy_previews(book, plans, models):
    """An old generic milling bay may still have its automatic VMC placeholder.

    Only suggest a visual for unambiguous, unconfigured machines. Never rewrite
    saved placement geometry, user choices, identity, or installation rules.
    """
    poses = {p["id"]: p["modelId"] for plan in plans for p in plan["stations"]}
    shapes = {m.shape: m.id for m in models.values() if m.active and m.builtin}
    candidates = {}
    for asset in book.assets.values():
        sid = asset.station_id
        if not asset.active or sid not in poses:
            continue
        spec = book.resources[asset.resource_id]
        current = models.get(poses[sid])
        if (
            spec.kind != "machine"
            or spec.equipment_type_id
            or spec.station_kind not in (None, "mill")
            or not current
            or not current.builtin
            or current.kind != "mill"
            or current.shape not in (None, "mill", "generic")
        ):
            continue
        hints = [
            shape
            for word, shape in (
                ("卧式加工中心", "horizontal"),
                ("龙门加工中心", "gantry"),
                ("立式加工中心", "mill"),
            )
            if word in spec.name
        ]
        if len(hints) == 1 and hints[0] in shapes and shapes[hints[0]] != current.id:
            candidates[sid] = (spec.id, asset.id, shapes[hints[0]])
    if not candidates:
        return {}
    choices = set(
        (
            await book.db.execute(
                select(AppearanceChoice.resource_id, AppearanceChoice.asset_id)
                .where(
                    AppearanceChoice.workshop_id == book.shop,
                    AppearanceChoice.resource_id.in_({rid for rid, _, _ in candidates.values()}),
                )
                .distinct()
            )
        ).all()
    )
    return {
        sid: {"baseId": poses[sid], "modelId": mid}
        for sid, (rid, aid, mid) in candidates.items()
        if (rid, None) not in choices and (rid, aid) not in choices
    }


async def layout_data(book):
    actor = book.actor
    models = await catalogue(book.db, book.shop)
    visible_areas = [actor.area_id] if actor.area_id else actor.areas
    history = await revisions(book.db, book.shop, visible_areas, 10 if book.can("layout.edit") else 1)
    plans = []
    for area in visible_areas:
        local = actor.at_area(area)
        editable = local.area_full and "layout.edit" in local.grants
        logs = [p for p in history if p.area_id == area]
        stations = [s for s in book.stations.values() if s.area_id == area]
        plan = current_plan(logs[0].plan if logs else None, stations, models)
        if not local.area_full:
            plan["fixtures"] = []
        plans.append(
            {
                **plan,
                "areaId": area,
                "revision": logs[0].revision if logs else None,
                "history": [
                    dict(revision=p.revision, at=iso(p.recorded_at), actor=p.actor, plan=p.plan) for p in logs
                ]
                if editable
                else [],
            }
        )
    catalogue_items = []
    previews = await legacy_previews(book, plans, models)
    used = {i["modelId"] for plan in plans for i in layout_items(plan)}
    used.update(p["modelId"] for p in previews.values())
    for m in models.values():
        if not book.can("models.read") and m.id not in used:
            continue
        source = book.models.get(m.source_id)
        if m.source_id and not source and m.id not in used:
            continue
        file_id = source.file_id if source else m.facility_file_id
        if not (
            file_id
            and book.can("models.read")
            and book.can("documents.download")
            and actor.can_view_file(file_id)
        ):
            file_id = None
        catalogue_items.append(
            dict(
                id=m.id,
                code=m.code,
                name=m.name,
                type=m.kind,
                width=m.width,
                depth=m.depth,
                builtin=m.builtin,
                active=m.active,
                hidden=m.hidden,
                templateId=m.template_id,
                custom=bool(m.source_id or m.facility_file_id),
                facilityFile=bool(m.facility_file_id),
                shape=m.shape or m.kind,
                front=m.front,
                detailed=bool(m.detail_source_id),
                resourceId=source.resource_id if source else None,
                version=source.version if source else None,
                detailSourceId=m.detail_source_id if m.detail_source_id in book.models else None,
                fileId=file_id,
                sourceId=source.id if source else None,
            )
        )
    return {"sceneModels": catalogue_items, "layouts": plans, "stationPreviews": previews}
