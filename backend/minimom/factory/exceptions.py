"""Explicit production corrections. No deletions of executed tasks or historical vouchers."""

from typing import Annotated, Literal

from pydantic import Field
from sqlalchemy import delete, func, select

from ..identity.tables import now
from .context import Action, Job, iso
from .fields import Code, Count, Id, Name, ensure
from .production import check_order, finish_step, scoped_task, steps
from .programs import invalidate
from .quality import Measurement, inspect, needs_first
from .records import trace
from .tables import Batch, Delivery, Handoff, Line, Order, ProgramIssue, Task, Trace, Version


def signed(job, reason, **values):
    return {**values, "actor": job.actor.name, "at": iso(now()), "revision": job.revision, "reason": reason}


async def untouched(job, batch):
    ensure(not batch.withdrawn and not batch.purpose and not batch.technical_hold, "batch_locked")
    tasks = list(await job.db.scalars(select(Task).where(Task.batch_id == batch.id)))
    ensure(
        tasks and all(t.state in {"waiting", "ready"} and not t.done and not t.operator_id for t in tasks),
        "batch_locked",
    )
    ensure(
        not await job.db.scalar(
            select(Trace.id).where(Trace.batch_id == batch.id, Trace.task_id.is_not(None))
        ),
        "batch_locked",
    )


async def withdraw(job, batch, reason):
    await untouched(job, batch)
    # The number, version and original dispatch remain reserved in the archived batch.
    await invalidate(
        job, ProgramIssue.task_id.in_(select(Task.id).where(Task.batch_id == batch.id)), "未开工批次已撤回"
    )
    await job.db.execute(delete(Task).where(Task.batch_id == batch.id))
    batch.withdrawn = reason
    trace(job, batch, "withdraw", batch.quantity, reason)
    version = await job.get(Version, batch.version_id)
    return {
        "batchId": batch.id,
        "batchNo": batch.number,
        "quantity": batch.quantity,
        "version": version.version,
        "drawing": version.drawing,
    }


class AdjustOrder(Action):
    right = "orders.plan"
    kind: Literal["order.adjust"]
    id: Id
    action: Literal["quantity", "cancel", "withdraw"]
    lineId: Id | None = None
    batchId: Id | None = None
    quantity: Count | None = None
    reason: Name

    async def execute(self, job):
        order = await job.get(Order, self.id)
        await check_order(job, order.id)
        ensure(not order.delivered, "order_closed")
        lines = {
            line.id: line for line in await job.db.scalars(select(Line).where(Line.order_id == order.id))
        }
        batches = list(
            await job.db.scalars(
                select(Batch).where(Batch.line_id.in_(list(lines)), Batch.withdrawn.is_(None))
            )
        )
        event = signed(job, self.reason, action=self.action)
        if self.action == "quantity":
            ensure(self.lineId in lines and self.quantity and not self.batchId, "invalid_state", 422)
            line = lines[self.lineId]
            operated = [b for b in batches if b.line_id == line.id]
            for batch in operated:
                await untouched(job, batch)
            ensure(
                self.quantity != line.quantity and self.quantity >= sum(b.quantity for b in operated),
                "order_allocated",
            )
            event.update(lineId=line.id, before=line.quantity, after=self.quantity, product=line.product_name)
            label = f"{line.product_name} 改量 {line.quantity} → {self.quantity} 件"
            line.quantity = self.quantity
        elif self.action == "withdraw":
            batch = next((b for b in batches if b.id == self.batchId), None)
            ensure(batch and not self.lineId and self.quantity is None, "invalid_state", 422)
            event.update(await withdraw(job, batch, self.reason))
            label = f"撤回 {batch.number} · {batch.quantity} 件"
        else:
            ensure(not self.lineId and not self.batchId and self.quantity is None, "invalid_state", 422)
            # Cancellation leaves no active stations, so only a factory-wide planner can archive it.
            ensure(job.actor.stations is None, "order_scope", 403)
            event["batches"] = [await withdraw(job, b, self.reason) for b in batches]
            order.cancel_reason = self.reason
            label = "取消订单"
        event["description"] = label
        order.adjustments = [*(order.adjustments or []), event]
        return order.id, f"{order.number} · {label} · {self.reason}"


class CorrectReport(Action):
    right = "tasks.read"
    kind: Literal["task.correct"]
    id: Id
    reportId: Id
    quantity: Annotated[int, Field(ge=0, le=10000000)]
    reason: Name

    async def execute(self, job):
        task, batch = await scoped_task(job, self.id)
        rights = job.actor.at_station(task.station_id).grants
        last = await job.db.scalar(
            select(Trace)
            .where(Trace.task_id == task.id, Trace.action == "report")
            .order_by(Trace.revision.desc())
            .limit(1)
        )
        ensure(last and last.id == self.reportId, "correction_stale")
        ensure(
            "tasks.assign" in rights
            or (
                last.operator_id == task.operator_id == job.actor.person_id
                and (
                    "tasks.report" in rights
                    or ("quality.decide" in rights and (await job.station(task.station_id)).kind == "qc")
                )
            ),
            "access_denied",
            403,
        )
        ensure(task.state in {"running", "blocked", "completed", "pendingInspection"}, "correction_locked")
        ensure(
            not await job.db.scalar(
                select(Trace.id).where(
                    Trace.batch_id == batch.id,
                    Trace.revision > last.revision,
                    Trace.action.not_in(
                        ["block", "resume", "assign", "handover", "use", "return", "replace", "stock.return"]
                    ),
                )
            ),
            "correction_locked",
        )
        ensure(self.quantity < last.quantity, "correction_count")
        following = await job.db.scalar(
            select(Task).where(Task.batch_id == batch.id, Task.sequence == task.sequence + 1)
        )
        if task.state == "completed":
            ensure(
                following and following.state == "ready" and not following.operator_id and not following.done,
                "correction_locked",
            )
            ensure(
                not await job.db.scalar(select(Handoff.id).where(Handoff.source_id == task.id)),
                "correction_locked",
            )
            following.state = "waiting"
            await invalidate(job, ProgramIssue.task_id == following.id, "上道工序更正报工")
        if task.state in {"completed", "pendingInspection"}:
            # The original fixtures have already been returned. Queue a new claim, never seize a busy station.
            task.state = "ready"
            task.operator_id = None
        delta = last.quantity - self.quantity
        ensure(task.done >= delta, "correction_locked")
        task.done -= delta
        trace(
            job,
            batch,
            "report.correct",
            delta,
            self.reason,
            task,
            detail={
                "reportId": last.id,
                "before": last.quantity,
                "after": self.quantity,
                "cumulative": task.done,
            },
        )
        return (
            task.id,
            f"{batch.number} · {task.name} 报工 {last.quantity} → {self.quantity} 件 · {self.reason}",
        )


class FirstArticle(Action):
    right = "quality.decide"
    kind: Literal["task.first"]
    id: Id
    decision: Literal["accept", "reject"]
    measurements: Annotated[list[Measurement], Field(max_length=30)] = Field(default_factory=list)
    reason: Name

    async def execute(self, job):
        task, batch = await scoped_task(job, self.id)
        ensure(
            batch.first_article == "pending"
            and task.sequence == batch.entry_sequence
            and task.done == 1
            and task.state == "running",
            "invalid_state",
        )
        readings, detail = await inspect(
            job, task, batch, "first", 1, self.measurements, self.decision == "accept"
        )
        if self.decision == "accept":
            batch.first_article = "accepted"
            trace(job, batch, "first.accept", 1, self.reason, task, readings, detail or None)
            if task.done == batch.quantity:
                await finish_step(job, batch, task)
            label = "首件通过"
        else:
            task.done = 0
            trace(job, batch, "first.reject", 1, self.reason, task, readings, detail or None)
            label = "首件退修"
        return task.id, f"{batch.number} · {label} · {self.reason}"


async def redirect(job: Job, batch: Batch, task_id: str, n: int, note: str):
    """Split exactly n pieces off their source. Preserve executed tasks and every previous handoff."""
    target = await job.get(Task, task_id)
    ensure(target.batch_id == batch.id, "invalid_state")
    version = await job.get(Version, batch.version_id)
    for step in version.operations[target.sequence :]:
        await job.station(step["stationId"])
    child = await job.put(
        Batch(
            workshop_id=job.shop,
            line_id=batch.line_id,
            version_id=batch.version_id,
            purpose="rework",
            first_article="pending" if target.sequence == 0 and needs_first(version) else None,
            origin_id=batch.id,
            number=f"RW-{job.revision:08d}",
            quantity=n,
        )
    )
    await steps(job, child, version, start=target.sequence)
    trace(
        job,
        child,
        "redirect",
        n,
        note,
        detail={"originId": batch.id, "originNo": batch.number, "step": target.name},
    )
    return child


class Replenish(Action):
    right = "orders.plan"
    kind: Literal["batch.replace"]
    id: Id
    number: Code
    quantity: Count
    reason: Name

    async def execute(self, job):
        source = await job.get(Batch, self.id)
        line = await job.get(Line, source.line_id)
        await check_order(job, line.order_id)
        ensure(not source.withdrawn and not source.technical_hold, "batch_locked")
        used = await job.db.scalar(
            select(func.sum(Batch.quantity)).where(
                Batch.origin_id == source.id, Batch.purpose == "replacement", Batch.withdrawn.is_(None)
            )
        )
        ensure(self.quantity + (used or 0) <= source.scrapped, "replacement_limit")
        # Never silently substitute a newer drawing or a different process.
        from .production import published

        version = await published(job, line, source.version_id)
        child = await job.put(
            Batch(
                workshop_id=job.shop,
                line_id=source.line_id,
                version_id=source.version_id,
                purpose="replacement",
                origin_id=source.id,
                number=self.number,
                quantity=self.quantity,
                first_article="pending" if source.first_article else None,
            )
        )
        await steps(job, child, version)
        trace(
            job,
            source,
            "replace.issue",
            child.quantity,
            self.reason,
            detail={"childId": child.id, "childNo": child.number},
        )
        trace(
            job,
            child,
            "replacement",
            child.quantity,
            self.reason,
            detail={"originId": source.id, "originNo": source.number},
        )
        return child.id, f"{source.number} · 报废补投 {child.number} · {child.quantity} 件"


class AdjustDelivery(Action):
    right = "deliveries.create"
    kind: Literal["delivery.adjust"]
    id: Id
    action: Literal["correct", "return"]
    quantity: Count
    reason: Name
    batchId: Id

    async def execute(self, job):
        doc = await job.get(Delivery, self.id)
        line = await job.get(Line, doc.line_id)
        await check_order(job, line.order_id)
        order = await job.get(Order, line.order_id)
        batch = await job.get(Batch, self.batchId)
        n = self.quantity
        initial = sum(x["quantity"] for x in doc.allocations if x["batchId"] == batch.id)
        reversed_n = sum(x["quantity"] for x in (doc.adjustments or []) if x["batchId"] == batch.id)
        ensure(
            batch.line_id == line.id and n <= initial - reversed_n and n <= batch.shipped, "delivery_limit"
        )
        task = await job.db.scalar(
            select(Task).where(Task.batch_id == batch.id).order_by(Task.sequence.desc())
        )
        await job.station(task.station_id, active=self.action == "return")
        batch.shipped -= n
        if self.action == "return":
            ensure(task.state in {"pendingInspection", "completed"}, "return_busy")
            batch.good -= n
            batch.released -= n
            task.state = "pendingInspection"
        order.delivered = None
        entry = signed(
            job, self.reason, action=self.action, quantity=n, batchId=batch.id, batchNo=batch.number
        )
        doc.adjustments = [*(doc.adjustments or []), entry]
        trace(
            job,
            batch,
            "delivery." + self.action,
            n,
            self.reason,
            task,
            detail={
                "deliveryId": doc.id,
                "number": doc.number,
                "shippedOn": doc.shipped_on,
            },
        )
        label = "客户退回待复检" if self.action == "return" else "出厂前冲销"
        return doc.id, f"{doc.number} · {label} {batch.number} · {n} 件 · {self.reason}"
