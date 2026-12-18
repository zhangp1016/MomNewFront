"""Batch transfers. Only receipt of the complete quantity releases the next operation."""

from typing import Annotated, Literal

from pydantic import Field
from sqlalchemy import select

from ..identity.tables import now
from .context import Action, Job, iso
from .fields import Id, Note, ensure
from .records import trace
from .tables import Batch, Factory, Handoff, Station, Task


async def require_execution(job: Job, task: Task, *, handoff=False):
    station = await job.station(task.station_id)
    grants = job.actor.at_station(station.id).grants
    # The inspector may execute the inspection operation without getting machining rights.
    ensure(
        "tasks.report" in grants
        or (handoff and "tasks.assign" in grants)
        or (station.kind == "qc" and "quality.decide" in grants),
        "access_denied",
        403,
    )


LABELS = {
    "created": "待转出",
    "send": "转出",
    "receive": "接收",
    "difference": "数量不符",
    "resolve": "复核后重发",
}


def record(job: Job, row: Handoff, batch: Batch, task: Task, action: str, quantity: int, note: str):
    event = {
        "action": action,
        "quantity": quantity,
        "note": note,
        "actor": job.actor.name,
        "actorId": job.actor.person_id,
        "at": iso(now()),
        "revision": job.revision,
    }
    row.events = [*row.events, event]
    trace(job, batch, "transfer." + action, quantity, note, task)


async def after_completion(job: Job, batch: Batch, source: Task, target: Task):
    start = await job.get(Station, source.station_id)
    end = await job.get(Station, target.station_id)
    ensure(target.state == "waiting" and start.area_id and end.area_id, "invalid_state")
    if start.area_id == end.area_id:
        target.state = "ready"
        return
    factory = await job.db.get(Factory, job.shop)
    simple = factory.handoff_mode == "simple"
    transfer = Handoff(
        workshop_id=job.shop,
        batch_id=batch.id,
        source_id=source.id,
        target_id=target.id,
        source_area_id=start.area_id,
        target_area_id=end.area_id,
        mode=factory.handoff_mode,
        state="transit" if simple else "pending",
        quantity=batch.quantity,
        events=[],
    )
    record(
        job,
        transfer,
        batch,
        source,
        "send" if simple else "created",
        batch.quantity,
        "完工自动转出" if simple else "上道工序已完工",
    )
    job.db.add(transfer)


def receive(job: Job, row: Handoff, batch: Batch, target: Task, count: int, note: str):
    ensure(row.state == "transit" and target.state == "waiting", "invalid_state")
    row.received = count
    if count != row.quantity:
        ensure(note, "reason_required", 422)
        row.state = "discrepancy"
        record(job, row, batch, target, "difference", count, note)
        return "difference"
    row.state = "received"
    target.state = "ready"
    record(job, row, batch, target, "receive", count, note)
    return "receive"


async def check_claim(job: Job, task: Task, batch: Batch, count: int | None, note: str):
    row = await job.db.scalar(
        select(Handoff).where(Handoff.workshop_id == job.shop, Handoff.target_id == task.id)
    )
    if not row or row.state == "received":
        ensure(count is None, "invalid_state")
        return
    ensure(row.mode == "simple" and row.state == "transit", "handoff_required")
    ensure(count == row.quantity, "receipt_required")
    receive(job, row, batch, task, count, note or "领取时确认数量")


class HandoffAction(Action):
    right = "tasks.read"
    kind: Literal["handoff.act"]
    id: Id
    action: Literal["send", "receive", "resolve"]
    quantity: Annotated[int, Field(ge=0, le=10_000_000)]
    note: Note = ""

    async def execute(self, job: Job):
        row = await job.get(Handoff, self.id)
        incoming = self.action == "receive"
        task = await job.get(Task, row.target_id if incoming else row.source_id)
        await require_execution(job, task, handoff=True)
        batch = await job.get(Batch, row.batch_id)
        ensure(not batch.technical_hold, "technical_hold")
        ensure(task.batch_id == batch.id and batch.quantity == row.quantity, "invalid_state")
        action = self.action
        if incoming:
            action = receive(job, row, batch, task, self.quantity, self.note)
        else:
            ensure(task.state == "completed", "invalid_state")
            ensure(row.state == ("pending" if action == "send" else "discrepancy"), "invalid_state")
            ensure(self.quantity == row.quantity, "transfer_count")
            if action == "resolve":
                ensure(self.note, "reason_required", 422)
            row.state = "transit"
            row.received = None
            record(job, row, batch, task, action, self.quantity, self.note)
        return row.id, f"{batch.number} · {LABELS[action]} {self.quantity} 件"
