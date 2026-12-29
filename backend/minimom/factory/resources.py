from typing import Annotated, Literal

from pydantic import Field
from sqlalchemy import delete, select, update

from .context import Action, Job
from .equipment import (
    check_installation,
    check_retirement,
    install_asset,
    position,
    recommended_model,
    set_station_type,
    transition,
    type_appearance,
)
from .fields import Count, Day, Id, Name, Note, StationKind, ensure
from .inventory import movement
from .numbering import NumberedAction
from .tables import Area, Asset, Calibration, ModelGrant, Resource, ResourceModel, SceneModel, Task, Usage


class SaveResource(NumberedAction):
    right = "resources.edit"
    kind: Literal["resource.save"]
    name: Name
    type: Literal["machine", "fixture", "toolAssembly", "gauge", "material"]
    unit: Annotated[Name, Field(max_length=16)]
    specification: Note = ""
    brand: Annotated[Note, Field(max_length=120)] = ""
    active: bool = True
    consumable: bool = False
    stationType: StationKind | None = None
    equipmentTypeId: Id | None = None
    useTypeAppearance: bool = False
    syncStationIds: Annotated[list[Id], Field(max_length=200)] = Field(default_factory=list)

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
                # Reactivating an old specification should never republish its originals.
                versions = select(ResourceModel.id).where(ResourceModel.resource_id == spec.id)
                await job.db.execute(delete(ModelGrant).where(ModelGrant.model_id.in_(versions)))
        else:
            ensure(not self.consumable or self.type == "toolAssembly", "resource_identity")
            spec = Resource(workshop_id=job.shop, kind=self.type, unit=self.unit, consumable=self.consumable)
        equipment = None
        ensure(not self.useTypeAppearance or self.equipmentTypeId, "invalid_station_type", 422)
        ensure(not self.syncStationIds or (self.useTypeAppearance and self.id), "invalid_station_type", 422)
        if self.stationType or self.equipmentTypeId:
            ensure(self.type == "machine", "invalid_station_type", 422)
            equipment = await set_station_type(
                job, spec, self.stationType, self.equipmentTypeId, adopt=self.useTypeAppearance
            )
        elif (
            self.model_fields_set.intersection({"stationType", "equipmentTypeId"}) and self.type == "machine"
        ):
            ensure(False, "station_type_required", 422)
        spec.code = await self.resolve_code(job, self.type)
        spec.name = self.name
        if "brand" in self.model_fields_set:
            spec.brand = self.brand or None
        spec.specification = self.specification
        spec.active = self.active
        await job.put(spec)
        if self.syncStationIds:
            # Reuse the same permission, override and collision checks as the appearance editor.
            from .appearances import SaveAppearance
            from .layouts import catalogue

            mid = await recommended_model(job, spec, await catalogue(job.db, job.shop))
            sync = SaveAppearance(
                kind="appearance.save", resourceId=spec.id, modelId=mid, stationIds=self.syncStationIds
            )
            _, summary = await sync.execute(job)
            return spec.id, f"资源规格 {spec.name} · {summary}"
        await type_appearance(job, spec, equipment, adopt=self.useTypeAppearance)
        return spec.id, f"资源规格 {spec.code} · {spec.name}"


async def install_from_layout(job: Job, area: Area, placements, models):
    """Bind only unassigned machines. The surrounding layout command owns the one layout revision."""
    from .appearances import choices, chosen_model

    if not placements:
        return
    job.require("resources.read")
    job.require("assets.edit")
    ids = [p[1] for p in placements]
    ensure(len(ids) == len(set(ids)), "layout_asset_duplicate")
    station_ids = [p[0].id for p in placements]
    occupied = await job.db.scalar(
        select(Asset.id)
        .join(Resource)
        .where(
            Asset.workshop_id == job.shop,
            Asset.station_id.in_(station_ids),
            Asset.active,
            Resource.kind == "machine",
        )
    )
    ensure(not occupied, "machine_bound")
    history = await choices(job.db, job.shop)
    for station, asset_id, model, confirm, equipment_type in placements:
        asset = await job.get(Asset, asset_id)
        ensure(asset.active and asset.balance > 0, "invalid_asset")
        ensure(not asset.station_id, "layout_asset_installed")
        ensure(
            asset.area_id == station.area_id or (not asset.area_id and job.actor.factory_wide),
            "area_denied",
            403,
        )
        spec = await job.get(Resource, asset.resource_id)
        ensure(spec.active and spec.kind == "machine", "invalid_asset")
        await check_installation(job, spec, station, confirm, equipment_type)
        ensure(model.kind == station.kind, "layout_asset_appearance")
        if equipment_type:
            history = await choices(job.db, job.shop)
        mid = chosen_model(history, spec.id, asset.id) or await recommended_model(job, spec, models)
        generic = model.builtin and (not model.shape or model.shape in (model.kind, "generic"))
        ensure(model.id == mid if mid else generic, "layout_asset_appearance")
        busy = await job.db.scalar(
            select(Usage.id).where(Usage.asset_id == asset.id, Usage.ended_at.is_(None))
        )
        ensure(not busy, "asset_busy")
        origin = await position(job, asset, True)
        install_asset(asset, station)
        movement(job, asset, "move", 0, transition(origin, await position(job, asset, True)))


class SaveAsset(NumberedAction):
    right = "assets.edit"
    kind: Literal["asset.save"]
    resourceId: Id
    stationId: Id | None = None
    areaId: Id | None = None
    source: Name
    location: Name | None = None
    confirmStationType: StationKind | None = None
    confirmEquipmentTypeId: Id | None = None
    retireStation: bool = False
    quantity: Count = 1
    active: bool = True

    async def execute(self, job: Job):
        spec = await job.get(Resource, self.resourceId)
        ensure(spec.active, "resource_disabled")
        machine = spec.kind == "machine"
        installing = bool(machine and self.active and self.stationId)
        ensure(installing or self.location, "storage_required", 422)
        confirm = self.confirmStationType or self.confirmEquipmentTypeId
        ensure(installing or not confirm, "invalid_station_type", 422)
        disconnected = False
        if self.id:
            asset = await job.get(Asset, self.id)
            if job.actor.parts:
                ensure(asset.area_id in job.actor.areas, "area_denied", 403)
            if job.actor.area_id and job.actor.stations is not None:
                ensure(asset.area_id == job.actor.area_id, "area_denied", 403)
            ensure(asset.resource_id == spec.id and asset.code == self.code, "resource_identity")
            if machine and asset.active and asset.station_id:
                ensure("stationId" in self.model_fields_set, "uninstall_required")
                ensure(self.active or not self.stationId, "uninstall_required")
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
            series = "batch" if spec.kind == "material" or spec.consumable else "asset"
            code = await self.resolve_code(job, series)
            asset = Asset(workshop_id=job.shop, code=code, resource_id=spec.id, balance=self.quantity)
        target = self.areaId
        prior_station = asset.station_id if asset.active else None
        if self.retireStation:
            ensure(self.id and machine and prior_station and not self.stationId, "uninstall_required")
            editor = job.actor.for_right("layout.edit")
            ensure(
                editor.can_view_station(prior_station) and editor.at_area(asset.area_id).area_full,
                "station_denied",
                403,
            )
        if self.stationId:
            station = await job.station(self.stationId)
            ensure(not target or target == station.area_id, "wrong_station")
            target = station.area_id
            if installing:
                ensure(asset.balance > 0, "invalid_asset")
                if prior_station != station.id or confirm:
                    await check_installation(
                        job, spec, station, self.confirmStationType, self.confirmEquipmentTypeId
                    )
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
        origin = await position(job, asset, machine) if self.id else None
        if installing:
            if prior_station != station.id:
                install_asset(asset, station)
            else:
                asset.area_id = target
        else:
            asset.area_id = target
            asset.location = self.location
            asset.station_id = None if machine else self.stationId
            if machine:
                asset.previous_storage = None
        asset.source = self.source
        asset.active = self.active
        await job.put(asset)
        destination = await position(job, asset, machine)
        if not self.id:
            movement(
                job,
                asset,
                "register",
                asset.balance,
                asset.source + " · " + (destination if machine else asset.location),
            )
        elif before != (asset.area_id, asset.location, asset.station_id, asset.active):
            movement(job, asset, "move", 0, transition(origin, destination))
        installed = asset.station_id if asset.active else None
        if spec.kind == "machine" and installed != prior_station:
            from .appearances import install

            if self.retireStation:
                old = await job.station(prior_station)
                await check_retirement(job, old)
                await install(job, spec, asset, prior_station, None, retire=True)
                old.active = False
                old.owner_id = None
                await job.put(old)
            else:
                await install(job, spec, asset, prior_station, installed)
        return asset.id, f"{spec.code} · {asset.code} · {destination if machine else asset.location}" + (
            f" · 同时停用工位 {old.code}" if self.retireStation else ""
        ) + (" · 采集已撤销" if disconnected else "")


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
        await job.db.execute(delete(ModelGrant).where(ModelGrant.model_id == model.id))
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
