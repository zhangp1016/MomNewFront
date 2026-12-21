from typing import Annotated, Literal

from pydantic import Field
from sqlalchemy import select, update

from .context import Action, Job
from .fields import Code, Count, Day, Id, Name, Note, ensure
from .inventory import movement
from .tables import Area, Asset, Calibration, Resource, ResourceModel, SceneModel, Task, Usage


class SaveResource(Action):
    right = "resources.edit"
    kind: Literal["resource.save"]
    id: Id | None = None
    code: Code
    name: Name
    type: Literal["machine", "fixture", "toolAssembly", "gauge", "material"]
    unit: Annotated[Name, Field(max_length=16)]
    specification: Note = ""
    brand: Annotated[Note, Field(max_length=120)] = ""
    active: bool = True
    consumable: bool = False

    async def execute(self, job: Job):
        if self.id:
            spec = await job.get(Resource, self.id)
            ensure(spec.kind == self.type and spec.unit == self.unit, "resource_identity")
            ensure(
                "consumable" not in self.model_fields_set or spec.consumable == self.consumable,
                "resource_identity",
            )
            if not self.active:
                asset = await job.db.scalar(
                    select(Asset.id).where(Asset.resource_id == spec.id, Asset.active)
                )
                ensure(not asset, "resource_in_use")
                ensure(
                    not await job.db.scalar(
                        select(SceneModel.id)
                        .join(ResourceModel, SceneModel.source_id == ResourceModel.id)
                        .where(SceneModel.active, ResourceModel.resource_id == spec.id)
                    ),
                    "scene_source_in_use",
                )
        else:
            ensure(not self.consumable or self.type == "toolAssembly", "resource_identity")
            spec = Resource(workshop_id=job.shop, kind=self.type, unit=self.unit, consumable=self.consumable)
        spec.code = self.code
        spec.name = self.name
        if "brand" in self.model_fields_set:
            spec.brand = self.brand or None
        spec.specification = self.specification
        spec.active = self.active
        await job.put(spec)
        return spec.id, f"资源规格 {spec.code} · {spec.name}"


class SaveAsset(Action):
    right = "assets.edit"
    kind: Literal["asset.save"]
    id: Id | None = None
    resourceId: Id
    code: Code
    stationId: Id | None = None
    areaId: Id | None = None
    source: Name
    location: Name
    quantity: Count = 1
    active: bool = True

    async def execute(self, job: Job):
        spec = await job.get(Resource, self.resourceId)
        ensure(spec.active, "resource_disabled")
        disconnected = False
        if self.id:
            asset = await job.get(Asset, self.id)
            if job.actor.parts:
                ensure(asset.area_id in job.actor.areas, "area_denied", 403)
            if job.actor.area_id and job.actor.stations is not None:
                ensure(asset.area_id == job.actor.area_id, "area_denied", 403)
            ensure(asset.resource_id == spec.id and asset.code == self.code, "resource_identity")
            busy = await job.db.scalar(
                select(Usage.id).where(Usage.asset_id == asset.id, Usage.ended_at.is_(None))
            )
            ensure(not busy, "asset_busy")
            if (
                spec.kind == "machine"
                and asset.station_id
                and (not self.active or self.stationId != asset.station_id)
            ):
                pending = await job.db.scalar(
                    select(Task.id).where(
                        Task.station_id == asset.station_id, Task.state.in_(["running", "blocked"])
                    )
                )
                ensure(not pending, "station_in_use")
                from .devices import disconnect
                from .programs import invalidate
                from .tables import ProgramIssue

                disconnected = await disconnect(job, asset.id)
                await invalidate(job, ProgramIssue.asset_id == asset.id, "实物停用或移出工位")
        else:
            ensure(spec.kind == "material" or spec.consumable or self.quantity == 1, "single_asset", 422)
            asset = Asset(workshop_id=job.shop, code=self.code, resource_id=spec.id, balance=self.quantity)
        target = self.areaId
        if self.stationId:
            station = await job.station(self.stationId)
            ensure(not target or target == station.area_id, "wrong_station")
            target = station.area_id
            if self.active and spec.kind == "machine":
                other = await job.db.scalar(
                    select(Asset.id)
                    .join(Resource)
                    .where(
                        Resource.kind == "machine",
                        Asset.station_id == self.stationId,
                        Asset.active,
                        Asset.id != self.id,
                    )
                )
                ensure(not other, "machine_bound")
        elif "areaId" not in self.model_fields_set:
            target = asset.area_id if self.id else job.actor.area_id
        if job.actor.area_id and job.actor.stations is not None:
            ensure(target == job.actor.area_id, "area_denied", 403)
        if job.actor.parts:
            ensure(target in job.actor.areas, "area_denied", 403)
        if target:
            ensure(target in job.actor.areas, "area_denied", 403)
        before = (asset.area_id, asset.location, asset.station_id, asset.active)
        prior_station = asset.station_id if asset.active else None
        asset.area_id = target
        asset.source = self.source
        asset.location = self.location
        asset.station_id = self.stationId
        asset.active = self.active
        await job.put(asset)
        if not self.id:
            movement(job, asset, "register", asset.balance, asset.source + " · " + asset.location)
        elif before != (target, asset.location, asset.station_id, asset.active):

            async def placement(where):
                area, location, station, active = where
                place = (await job.db.get(Area, area)).name if area else "全厂共享"
                if station:
                    from .tables import Station

                    place += " · " + (await job.get(Station, station)).code
                return f"{place} / {location}" + ("" if active else "（停用）")

            destination = await placement((target, asset.location, asset.station_id, asset.active))
            movement(
                job,
                asset,
                "move",
                0,
                f"{await placement(before)} → {destination}",
            )
        installed = asset.station_id if asset.active else None
        if spec.kind == "machine" and installed != prior_station:
            from .appearances import install

            await install(job, spec, asset, prior_station, installed)
        return asset.id, f"{spec.code} · {asset.code} · {asset.location}" + (
            " · 采集已撤销" if disconnected else ""
        )


class Calibrate(Action):
    right = "gauges.calibrate"
    kind: Literal["gauge.calibrate"]
    id: Id
    validUntil: Day
    certificate: Name

    async def execute(self, job: Job):
        asset = await job.get(Asset, self.id)
        spec = await job.get(Resource, asset.resource_id)
        ensure(asset.active and spec.kind == "gauge", "not_a_gauge")
        ensure(self.validUntil >= job.actor.business_date, "invalid_expiry")
        job.db.add(
            Calibration(
                workshop_id=job.shop,
                asset_id=asset.id,
                certificate=self.certificate,
                valid_until=self.validUntil,
                inspector=job.actor.person_id,
            )
        )
        asset.valid_until = self.validUntil
        return asset.id, f"校准 {asset.code} · {self.certificate} · 有效至 {self.validUntil}"


class RevokeModel(Action):
    right = "resources.edit"
    kind: Literal["model.revoke"]
    id: Id

    async def execute(self, job: Job):
        model = await job.get(ResourceModel, self.id)
        ensure(job.actor.can_view_file(model.file_id), "not_found", 404)
        ensure(model.validation != "revoked", "invalid_state")
        ensure(
            not await job.db.scalar(
                select(SceneModel.id).where(
                    (SceneModel.source_id == model.id) | (SceneModel.detail_source_id == model.id),
                    SceneModel.active,
                )
            ),
            "scene_source_in_use",
        )
        model.validation = "revoked"
        model.preferred = False
        return model.id, f"停用模型 {model.version} · {model.target}"


async def clear_preference(job, rid, purpose, target):
    await job.db.execute(
        update(ResourceModel)
        .where(
            ResourceModel.workshop_id == job.shop,
            ResourceModel.resource_id == rid,
            ResourceModel.purpose == purpose,
            ResourceModel.target == target,
            ResourceModel.preferred,
        )
        .values(preferred=False)
    )


class PreferModel(Action):
    right = "resources.edit"
    kind: Literal["model.prefer"]
    id: Id
    preferred: bool = True

    async def execute(self, job):
        model = await job.get(ResourceModel, self.id)
        ensure(job.actor.can_view_file(model.file_id), "not_found", 404)
        resource = await job.get(Resource, model.resource_id)
        ensure(resource.active and model.validation != "revoked", "invalid_state")
        if self.preferred:
            await clear_preference(job, resource.id, model.purpose, model.target)
        model.preferred = self.preferred
        label = "设为推荐" if self.preferred else "取消推荐"
        return (
            model.id,
            f"{resource.code} · {model.target} · {model.version} · {label}",
        )


async def available(
    job: Job,
    asset: Asset,
    spec: Resource,
    station_id: str,
    quantity: int,
    *,
    inspecting_task: str | None = None,
):
    ensure(asset.resource_id == spec.id and spec.active and asset.active, "invalid_asset")
    ensure(asset.station_id in (None, station_id), "wrong_station")
    if asset.area_id:
        station = await job.station(station_id)
        ensure(asset.area_id == station.area_id, "wrong_area")
    if spec.kind == "gauge":
        ensure(asset.valid_until and asset.valid_until >= job.actor.business_date, "gauge_overdue")
    if spec.kind == "material" or spec.consumable:
        ensure(asset.balance >= quantity, "stock_shortage")
    else:
        query = select(Usage.id).where(Usage.asset_id == asset.id, Usage.ended_at.is_(None))
        if inspecting_task and spec.kind == "gauge":
            query = query.where(Usage.task_id != inspecting_task)
        busy = await job.db.scalar(query)
        ensure(not busy and quantity == 1, "asset_busy")
