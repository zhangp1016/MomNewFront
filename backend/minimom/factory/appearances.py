"""Default and per-asset appearances. Only explicit installation or sync repins a floor plan."""

from collections import defaultdict
from typing import Annotated, Literal
from uuid import uuid4

from pydantic import Field
from sqlalchemy import func, select
from sqlalchemy.orm import undefer

from .context import Action
from .equipment import recommended_model, shape_allowed
from .fields import Code, Id, Name, ensure
from .files import MAX_FILE, BinaryModel, Original
from .layouts import (
    MACHINES,
    Dimension,
    catalogue,
    current_plan,
    latest,
    standard_models,
    validate_glb,
    validate_positions,
)
from .tables import (
    AppearanceChoice,
    Asset,
    FileRevision,
    LayoutRevision,
    Resource,
    ResourceModel,
    SceneModel,
    Station,
)


async def choices(db, shop, resource_id=None, limit=1):
    rank = func.row_number().over(
        partition_by=(AppearanceChoice.resource_id, AppearanceChoice.asset_id),
        order_by=AppearanceChoice.revision.desc(),
    )
    query = select(AppearanceChoice.id, rank.label("n")).where(AppearanceChoice.workshop_id == shop)
    if resource_id:
        query = query.where(AppearanceChoice.resource_id == resource_id)
    recent = query.subquery()
    rows = (
        select(AppearanceChoice).join(recent, AppearanceChoice.id == recent.c.id).where(recent.c.n <= limit)
    )
    result = defaultdict(list)
    for row in await db.scalars(rows.order_by(AppearanceChoice.revision.desc())):
        result[row.resource_id, row.asset_id].append(row)
    return result


async def selected(job, mid):
    history = await choices(job.db, job.shop)
    if any(rows[0].model_id == mid for rows in history.values()):
        return True
    # An installed asset can keep its old version even when temporarily off the floor.
    records = await job.db.scalars(
        select(Asset).where(Asset.workshop_id == job.shop, Asset.active, Asset.station_id.is_not(None))
    )
    pinned = {a.station_id: a.area_id for a in records if managed(history, a)}
    if not pinned:
        return False
    from .layouts import revisions

    for layout in await revisions(job.db, job.shop, set(pinned.values())):
        if any(i["id"] in pinned and i["modelId"] == mid for i in layout.plan["stations"]):
            return True
    return False


def chosen_model(history, spec_id, asset_id):
    override = history[spec_id, asset_id]
    default = history[spec_id, None]
    return (override and override[0].model_id) or (default and default[0].model_id) or None


def managed(history, asset):
    return bool(chosen_model(history, asset.resource_id, asset.id))


async def check_pinned(job, area, stations, poses, models):
    """Moving a station (including restoring a layout) cannot silently replace its installed machine."""
    installed = {
        a.station_id: a
        for a in await job.db.scalars(
            select(Asset)
            .join(Resource)
            .where(
                Asset.workshop_id == job.shop,
                Asset.active,
                Resource.kind == "machine",
                Asset.area_id == area,
                Asset.station_id.is_not(None),
            )
        )
    }
    if installed:
        history = await choices(job.db, job.shop)
        plan = current_plan(await latest(job.db, job.shop, area), stations.values(), models)
        pinned = {s["id"]: s["modelId"] for s in plan["stations"]}
        for pose in poses:
            asset = installed.get(pose.id)
            if not asset or pose.modelId == pinned[pose.id]:
                continue
            ensure(not managed(history, asset), "appearance_pinned")
            # Layout-first shops may still select a compatible generic shape before cataloguing.
            scene = models.get(pose.modelId)
            spec = await job.get(Resource, asset.resource_id)
            ensure(not spec.equipment_type_id, "appearance_pinned")
            if scene and scene.source_id:
                source = await job.get(ResourceModel, scene.source_id)
                ensure(source.resource_id == asset.resource_id, "scene_source")


async def repin(job, models, changes, *, vacated=None, retire=False):
    """Validate the entire room once per area, preserving poses, facilities and unplaced stations."""
    grouped = defaultdict(dict)
    for station, mid in changes:
        if mid:
            scene = models.get(mid)
            ensure(scene and scene.active, "scene_unavailable")
            ensure(scene.kind == station.kind, "appearance_type")
        grouped[station.area_id][station.id] = mid
    for area, updates in grouped.items():
        stations = list(
            await job.db.scalars(
                select(Station).where(
                    Station.workshop_id == job.shop,
                    Station.area_id == area,
                    Station.active,
                )
            )
        )
        plan = current_plan(await latest(job.db, job.shop, area), stations, models)
        codes = {s.id: s.code for s in stations}
        changed = False
        for pose in plan["stations"]:
            sid = pose["id"]
            pose["code"] = codes[sid]
            if sid not in updates:
                continue
            target = updates[sid]
            if not target:
                # Removing an asset cannot leave its private GLB on a vacant station.
                old = models[pose["modelId"]]
                target = standard_models(models)[old.kind] if old.source_id else old.id
            # Uninstalling hardware leaves a usable bay, not a phantom machine.
            if sid == vacated and models[target].kind != "qc":
                pose["reserved"] = True
                changed = True
            elif pose.pop("reserved", False):
                changed = True
            if target != pose["modelId"]:
                changed = True
                pose["modelId"] = target
            if sid == vacated and retire:
                pose["placed"] = False
                changed = True
        ensure(set(updates) <= codes.keys(), "layout_stations")
        # A multi-purpose bay can change family even when the resolved preset
        # equals the fallback in current_plan. Recheck the real footprint as well.
        if changed or any(updates.values()):
            validate_positions(plan, models)
            job.db.add(
                LayoutRevision(
                    workshop_id=job.shop,
                    area_id=area,
                    revision=job.revision,
                    actor=job.actor.name,
                    plan=plan,
                )
            )


async def install(job, spec, asset, old, new, *, retire=False):
    models = await catalogue(job.db, job.shop)
    changes = []
    if old:
        changes.append((await job.station(old), None))
    if new:
        station = await job.station(new)
        history = await choices(job.db, job.shop, spec.id)
        mid = chosen_model(history, spec.id, asset.id) or await recommended_model(job, spec, models)
        if not mid:
            # A shop can lay out stations first. Preserve its chosen shape, except another
            # specification's private appearance, which must not follow a different machine.
            plan = await latest(job.db, job.shop, station.area_id)
            pose = current_plan(plan, [station], models)["stations"][0]
            visual = models[pose["modelId"]]
            if visual.source_id:
                source = await job.db.get(ResourceModel, visual.source_id)
                if source.resource_id != spec.id:
                    changes.append((station, None))
            elif pose.get("reserved"):
                changes.append((station, visual.id))
        else:
            changes.append((station, mid))
    await repin(job, models, changes, vacated=old, retire=retire)


class BinaryFacility(Action):
    """A shared layout prop has no stock count, machine specification or engineering original."""

    right = "resources.edit"
    kind: Literal["facility.upload"]
    code: Code
    name: Name
    type: Literal["rack", "bench", "cart", "facility"]
    width: Dimension
    depth: Dimension
    front: Literal[0, 90, 180, 270] = 0
    fileName: Name
    content: bytes = Field(exclude=True, repr=False, min_length=1, max_length=MAX_FILE)

    async def execute(self, job):
        job.require("models.read")
        job.require("documents.download")
        ensure(job.actor.factory_wide and job.actor.area_id is None, "factory_required", 403)
        ensure(self.fileName.lower().endswith(".glb"), "scene_source")
        validate_glb(self.content)
        file = Original.model_construct(name=self.fileName, version="V1", content=self.content)
        doc = await file.save(job, "facility", None)
        scene = await job.put(
            SceneModel(
                workshop_id=job.shop,
                code=self.code,
                name=self.name,
                kind=self.type,
                width=self.width,
                depth=self.depth,
                front=self.front,
                facility_file_id=doc.id,
            )
        )
        return scene.id, f"登记辅助设施 {scene.code} · {scene.name}"


class Target(Action):
    right = "resources.edit"
    resourceId: Id
    assetId: Id | None = None
    stationIds: Annotated[list[Id], Field(max_length=200)] = Field(default_factory=list)

    async def resource(self, job):
        job.require("models.read")
        ensure(job.actor.factory_wide, "factory_required", 403)
        spec = await job.get(Resource, self.resourceId)
        ensure(spec.active and spec.kind == "machine", "appearance_type")
        return spec

    async def apply(self, job, spec, mid):
        models = await catalogue(job.db, job.shop)
        scene = models.get(mid)
        if mid:
            ensure(
                scene and scene.active and scene.kind in MACHINES and scene.kind != "manual",
                "scene_unavailable",
            )
            ensure(not spec.station_kind or scene.kind == spec.station_kind, "appearance_type")
            ensure(shape_allowed(spec.equipment_type_id, scene), "appearance_type")
            if scene.source_id:
                source = await job.get(ResourceModel, scene.source_id)
                ensure(
                    source.resource_id == spec.id
                    and source.purpose == "display"
                    and source.validation != "revoked",
                    "scene_source",
                )
        history = await choices(job.db, job.shop, spec.id)
        previous = history[spec.id, self.assetId]
        current = previous[0].model_id if previous else None
        ensure(not mid or not scene.hidden or mid == current, "preset_hidden")
        ensure(current != mid or self.stationIds, "appearance_unchanged")
        ensure(len(set(self.stationIds)) == len(self.stationIds), "layout_duplicate")
        changes = []
        label = spec.code
        if self.assetId:
            job.require("assets.edit")
            asset = await job.get(Asset, self.assetId)
            ensure(not self.stationIds and asset.active and asset.resource_id == spec.id, "invalid_asset")
            defaults = history[spec.id, None]
            base = defaults[0].model_id if defaults else None
            if base and mid:
                ensure(models[base].kind == scene.kind, "appearance_type")
            if asset.station_id:
                station = await job.station(asset.station_id)
                target = mid or base or await recommended_model(job, spec, models)
                changes.append((station, target or standard_models(models)[station.kind]))
            label += f" · {asset.code}"
        else:
            ensure(mid or not self.stationIds, "scene_unavailable")
            installed = dict(
                (
                    await job.db.execute(
                        select(Station.id, Asset.id)
                        .join(Asset, Asset.station_id == Station.id)
                        .where(
                            Station.workshop_id == job.shop,
                            Asset.resource_id == spec.id,
                            Asset.active,
                            Station.active,
                        )
                    )
                ).all()
            )
            if mid:
                kinds = set(
                    await job.db.scalars(select(Station.kind).where(Station.id.in_(installed.keys())))
                )
                ensure(not kinds or kinds == {scene.kind}, "appearance_type")
                ensure(
                    all(
                        not rows or not rows[0].model_id or models[rows[0].model_id].kind == scene.kind
                        for (_, aid), rows in history.items()
                        if aid
                    ),
                    "appearance_type",
                )
            for sid in self.stationIds:
                station = await job.station(sid)
                ensure(sid in installed, "wrong_station")
                custom = history[spec.id, installed[sid]]
                ensure(not custom or not custom[0].model_id, "appearance_override")
                changes.append((station, mid))
        if changes:
            job.require("layout.edit")
            ensure(job.actor.area_full, "station_denied", 403)
            await repin(job, models, changes)
        if mid != current:
            job.db.add(
                AppearanceChoice(
                    workshop_id=job.shop,
                    resource_id=spec.id,
                    asset_id=self.assetId,
                    model_id=mid,
                    revision=job.revision,
                    actor=job.actor.name,
                )
            )
        name = f"{scene.name} ({scene.code})" if mid else ("沿用规格" if self.assetId else "待选择")
        return spec.id, f"{label} · 三维外观 {name} · 同步 {len(changes)} 个工位"


class SaveAppearance(Target):
    kind: Literal["appearance.save"]
    modelId: Id | None

    async def execute(self, job):
        return await self.apply(job, await self.resource(job), self.modelId)


class PublishAppearance(Target):
    type: Literal["mill", "lathe", "drill", "qc"]
    name: Name
    width: Dimension
    depth: Dimension
    front: Literal[0, 90, 180, 270] = 0

    async def publish(self, job, spec, source_id, detail_id=None):
        scene = await job.put(
            SceneModel(
                workshop_id=job.shop,
                code="VIS-" + uuid4().hex[:12].upper(),
                name=self.name,
                kind=self.type,
                width=self.width,
                depth=self.depth,
                front=self.front,
                source_id=source_id,
                detail_source_id=detail_id,
            )
        )
        return await self.apply(job, spec, scene.id)


class LinkAppearance(PublishAppearance):
    """Reuse archived display GLBs without duplicating source files."""

    kind: Literal["appearance.link"]
    sourceId: Id
    detailId: Id | None = None

    async def execute(self, job):
        spec = await self.resource(job)
        job.require("documents.download")
        ensure(self.sourceId != self.detailId, "scene_source")
        versions = set()
        for key in (self.sourceId, self.detailId):
            if not key:
                continue
            source = await job.get(ResourceModel, key)
            ensure(
                source.resource_id == spec.id
                and source.purpose == "display"
                and source.validation != "revoked",
                "scene_source",
            )
            ensure(job.actor.can_view_file(source.file_id), "access_denied", 403)
            file = await job.db.scalar(
                select(FileRevision)
                .options(undefer(FileRevision.content))
                .where(
                    FileRevision.id == source.file_id,
                    FileRevision.workshop_id == job.shop,
                )
            )
            ensure(file and file.kind == "model" and file.name.lower().endswith(".glb"), "scene_source")
            validate_glb(file.content)
            versions.add(source.version)
        ensure(len(versions) == 1, "scene_source")
        return await self.publish(job, spec, self.sourceId, self.detailId)


class BinaryAppearance(PublishAppearance):
    """One atomic binary command, optionally carrying a second, detailed panorama GLB."""

    kind: Literal["appearance.upload"]
    version: Code
    fileName: Name
    fileSize: Annotated[int, Field(ge=1, le=MAX_FILE)]
    detailName: Name | None = None
    content: bytes = Field(exclude=True, repr=False, min_length=1, max_length=2 * MAX_FILE)

    async def execute(self, job):
        spec = await self.resource(job)
        job.require("documents.download")
        extra = len(self.content) - self.fileSize
        ensure(0 <= extra <= MAX_FILE and bool(extra) == bool(self.detailName), "file_size", 413)
        ids = []
        for name, role, data in (
            (self.fileName, "车间外观", self.content[: self.fileSize]),
            (self.detailName, "全景外观", self.content[self.fileSize :]),
        ):
            if name:
                ensure(name.lower().endswith(".glb"), "scene_source")
                validate_glb(data)
                original = BinaryModel(
                    kind="model.upload",
                    name=name,
                    version=self.version,
                    resourceId=spec.id,
                    purpose="display",
                    target=role,
                    unit="m",
                    source="企业自有",
                    license="厂内展示",
                    content=data,
                )
                mid, _ = await original.execute(job)
                ids.append(mid)
        return await self.publish(job, spec, *ids)
