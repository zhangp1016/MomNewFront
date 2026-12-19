"""Production history is written inside the same transaction as each state change."""

from collections import deque

from sqlalchemy import select

from .context import Job
from .tables import Batch, Task, Trace


def trace(
    job: Job,
    batch: Batch,
    action: str,
    quantity: int,
    note: str,
    task: Task | None = None,
    measurements: list[dict] | None = None,
    detail: dict | None = None,
):
    job.db.add(
        Trace(
            workshop_id=job.shop,
            batch_id=batch.id,
            task_id=task.id if task else None,
            action=action,
            quantity=quantity,
            note=note,
            measurements=measurements,
            detail=detail,
            operator_id=job.actor.person_id,
            operator_name=job.actor.name,
            revision=job.revision,
        )
    )


async def inspection_sources(job, task, quantity):
    """Allocate reported pieces FIFO, retaining the origin of each reported rework quantity.

    Quantities are batch-level evidence and do not imply individual serial numbers.
    """
    events = await job.db.scalars(
        select(Trace)
        .where(
            Trace.workshop_id == job.shop,
            Trace.task_id == task.id,
            Trace.action.in_(
                ("pass", "rework", "report", "scrap", "report.correct", "delivery.return", "first.reject")
            ),
        )
        .order_by(Trace.revision)
    )
    pending = deque()
    redo = deque()

    def take(queue, n):
        out = []
        while queue and n:
            part = queue[0]
            used = min(n, part["quantity"])
            out.append({**part, "quantity": used})
            n -= used
            part["quantity"] -= used
            if not part["quantity"]:
                queue.popleft()
        if n:
            out.append({"quantity": n})
        return out

    for event in events:
        if event.action == "report":
            for part in take(redo, event.quantity):
                pending.append({**part, "reportId": event.id})
        elif event.action in {"report.correct", "first.reject"}:
            left = event.quantity
            while left and pending:
                last = pending[-1]
                used = min(left, last["quantity"])
                if "reworkId" in last:
                    redo.appendleft({"reworkId": last["reworkId"], "quantity": used})
                last["quantity"] -= used
                left -= used
                if not last["quantity"]:
                    pending.pop()
        elif event.action == "delivery.return":
            pending.append({"deliveryId": event.detail["deliveryId"], "quantity": event.quantity})
        else:
            take(pending, event.quantity)
            if event.action == "rework" and not (event.detail or {}).get("childId"):
                redo.append({"reworkId": event.id, "quantity": event.quantity})
    selected = take(pending, quantity)
    return {"sources": selected, "rechecked": sum(row["quantity"] for row in selected if row.get("reworkId"))}
