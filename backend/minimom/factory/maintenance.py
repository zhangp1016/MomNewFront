"""Machine service log. A tool number is a manual reference, never a stock movement."""

from typing import Literal

from sqlalchemy import select

from .context import Action, Job, iso
from .fields import Code, Day, Id, Note, ensure
from .monitoring import installed
from .tables import MachineService

TYPES = {
    "check": "点检",
    "replace": "更换刀具或刀片",
    "repair": "故障维修",
    "service": "完成保养",
    "plan": "安排保养",
}


class RecordService(Action):
    right = "maintenance.record"
    kind: Literal["device.service"]
    stationId: Id
    assetId: Id
    category: Literal["check", "replace", "repair", "service", "plan"]
    tool: Code | None = None
    nextDue: Day | None = None
    note: Note

    async def execute(self, job: Job):
        station = await job.station(self.stationId)
        actor = job.actor.at_station(station.id)
        actor.require("resources.read", job.shop)
        actor.require("tasks.read", job.shop)
        asset = await installed(job.db, station)
        ensure(asset and asset.id == self.assetId and station.kind != "qc", "machine_required")
        ensure(bool(self.note) and (self.category == "replace") == bool(self.tool), "service_detail", 422)
        ensure(
            (self.category != "plan" or self.nextDue)
            and (
                not self.nextDue
                or self.category in {"plan", "service"}
                and self.nextDue >= actor.business_date
            ),
            "service_date",
            422,
        )
        entry = await job.put(
            MachineService(
                workshop_id=job.shop,
                asset_id=asset.id,
                station_id=station.id,
                station_code=station.code,
                revision=job.revision,
                operator_id=actor.person_id,
                operator_name=actor.name,
                category=self.category,
                tool=self.tool,
                next_due=self.nextDue,
                note=self.note,
            )
        )
        return entry.id, f"{station.code} · {asset.code} · {TYPES[self.category]}"


async def service_log(db, actor, station):
    asset = await installed(db, station)
    if not asset:
        return None
    # A new installation never inherits the old machine's history. Do not expose
    # notes made at a previous station outside the viewer's permitted range.
    query = select(MachineService).where(
        MachineService.workshop_id == actor.workshop_id,
        MachineService.asset_id == asset.id,
    )
    if actor.stations is not None:
        query = query.where(MachineService.station_id.in_(actor.stations))
    query = query.order_by(MachineService.revision.desc())
    rows = list(await db.scalars(query.limit(31)))
    plan = next((r for r in rows if r.category in {"service", "plan"}), None)
    if not plan and len(rows) > 30:
        plan = await db.scalar(query.where(MachineService.category.in_(("service", "plan"))).limit(1))
    replacement = next((r for r in rows if r.category == "replace"), None)
    if not replacement and len(rows) > 30:
        replacement = await db.scalar(query.where(MachineService.category == "replace").limit(1))
    return {
        "assetId": asset.id,
        "nextDue": plan.next_due if plan else None,
        "lastReplacement": {"tool": replacement.tool, "at": iso(replacement.recorded_at)}
        if replacement
        else None,
        "today": actor.business_date,
        "more": len(rows) > 30,
        "entries": [
            {
                "id": row.id,
                "station": row.station_code,
                "operator": row.operator_name,
                "at": iso(row.recorded_at),
                "category": row.category,
                "tool": row.tool,
                "nextDue": row.next_due,
                "note": row.note,
            }
            for row in rows[:30]
        ],
    }
