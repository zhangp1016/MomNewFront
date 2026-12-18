"""Factory settings and the lifecycle of real manufacturing areas."""

from typing import Literal

from sqlalchemy import select, update

from ..identity.tables import LoginSession, Workshop
from .context import Action, Job
from .fields import Code, Id, Name, ensure
from .tables import Account, Area, AreaGrant, Asset, Factory, FileRevision, LayoutRevision, Station, Task


async def area_for(job: Job, requested: str | None = None) -> Area:
    selected = job.actor.area_id
    if requested:
        ensure(not selected or selected == requested, "area_denied", 403)
        selected = requested
    if not selected:
        ensure(len(job.actor.areas) == 1, "area_required", 422)
        selected = job.actor.areas[0]
    ensure(selected in job.actor.areas, "area_denied", 403)
    if job.actor.parts:
        job.actor = job.actor.at_area(selected)
    area = await job.db.get(Area, selected)
    ensure(area and area.factory_id == job.shop and area.active, "area_denied", 403)
    return area


class SaveFactory(Action):
    right = "workshop.edit"
    kind: Literal["factory.save"]
    name: Name
    handoffMode: Literal["simple", "strict"]

    async def execute(self, job: Job):
        plant = await job.db.get(Factory, job.shop)
        plant.name = self.name
        plant.handoff_mode = self.handoffMode
        mode = "严格" if self.handoffMode == "strict" else "简易"
        return job.shop, f"工厂设置 · {self.name} · {mode}交接"


async def owned_area(job: Job, area_id: str):
    a = await job.db.get(Area, area_id)
    ensure(a and a.factory_id == job.shop, "not_found", 404)
    return a


class SaveArea(Action):
    right = "workshop.edit"
    kind: Literal["area.save"]
    id: Id | None = None
    code: Code
    name: Name
    type: Literal["machining", "quality", "assembly", "support"] = "machining"

    async def execute(self, job: Job):
        a = await owned_area(job, self.id) if self.id else Area(factory_id=job.shop)
        a.name, a.code, a.kind = self.name, self.code, self.type
        await job.put(a)
        if len(job.actor.areas) == 1 and self.id in job.actor.areas:
            (await job.db.get(Workshop, job.shop)).name = self.name
        return a.id, ("更新" if self.id else "新增") + f"车间 {a.code} · {a.name}"


class AreaStatus(Action):
    right = "workshop.edit"
    kind: Literal["area.status"]
    id: Id
    action: Literal["disable", "enable", "delete"]

    async def execute(self, job: Job):
        a = await owned_area(job, self.id)
        if self.action == "enable":
            ensure(not a.active, "invalid_state")
            a.active = True
            return a.id, f"启用车间 {a.name}"
        ensure(not a.active or len(job.actor.areas) > 1, "last_area")
        station = select(Station.id).where(Station.area_id == a.id)
        asset = select(Asset.id).where(Asset.area_id == a.id)
        pending = await job.db.scalar(
            select(Task.id).where(Task.station_id.in_(station), Task.state != "completed")
        )
        ensure(not pending, "area_busy")
        ensure(
            not await job.db.scalar(select(AreaGrant.account_id).where(AreaGrant.area_id == a.id)),
            "area_staff",
        )
        if self.action == "disable":
            ensure(a.active, "invalid_state")
            station = station.where(Station.active)
            asset = asset.where(Asset.active)
        else:
            ensure(
                not await job.db.scalar(select(LayoutRevision.id).where(LayoutRevision.area_id == a.id)),
                "area_history",
            )
            ensure(
                not await job.db.scalar(select(FileRevision.id).where(FileRevision.area_id == a.id)),
                "area_history",
            )
        ensure(not await job.db.scalar(station) and not await job.db.scalar(asset), "area_not_empty")
        await job.db.execute(update(LoginSession).where(LoginSession.area_id == a.id).values(area_id=None))
        await job.db.execute(update(Account).where(Account.last_area_id == a.id).values(last_area_id=None))
        if self.action == "delete":
            await job.db.delete(a)
            return a.id, f"删除空车间 {a.name}"
        a.active = False
        return a.id, f"停用车间 {a.name}"
