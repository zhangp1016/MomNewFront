"""One delivery note covers one sales line and one locked drawing revision."""

from sqlalchemy import func, select

from .context import Job
from .fields import ensure
from .records import trace
from .tables import Batch, Delivery, Line, Order, Task, Version


async def issue_note(
    job: Job,
    line: Line,
    drawing: str,
    quantity: int,
    number: str | None,
    day: str | None,
    note: str,
    *,
    only: Batch | None = None,
):
    order = await job.get(Order, line.order_id)
    ensure(not order.cancel_reason and not order.delivered, "excess_delivery")
    shipped_on = day or job.actor.business_date
    ensure(order.registered <= shipped_on <= job.actor.business_date, "delivery_date", 422)
    rows = (
        await job.db.execute(
            select(Batch, Version)
            .join(Version, Batch.version_id == Version.id)
            .where(
                Batch.workshop_id == job.shop,
                Batch.line_id == line.id,
                Version.drawing == drawing,
                Batch.technical_hold.is_(None),
                Batch.withdrawn.is_(None),
                Batch.released > Batch.shipped,
            )
            .order_by(Batch.number, Batch.id)
        )
    ).all()
    if not rows and only is None and {"orders.detail", "packages.read"} <= job.actor.grants:
        # A matching batch can be fully shipped, frozen or not yet released. Never
        # suggest substituting a different drawing for a valid but exhausted one.
        matched = await job.db.scalar(
            select(Batch.id)
            .join(Version, Batch.version_id == Version.id)
            .where(
                Batch.workshop_id == job.shop,
                Batch.line_id == line.id,
                Batch.withdrawn.is_(None),
                Version.drawing == drawing,
            )
            .limit(1)
        )
        ensure(matched, "delivery_drawing")
    left = quantity
    allocations = []
    allocated = []
    for batch, version in rows:
        if not left:
            break
        if only is not None and batch.id != only.id:
            continue
        take = min(left, batch.released - batch.shipped)
        allocations.append(
            {
                "batchId": batch.id,
                "batchNo": batch.number,
                "versionId": version.id,
                "version": version.version,
                "quantity": take,
            }
        )
        allocated.append((batch, take))
        left -= take
    ensure(not left, "excess_delivery")
    doc = await job.put(
        Delivery(
            workshop_id=job.shop,
            line_id=line.id,
            number=number or f"DN-{shipped_on.replace('-', '')}-{job.revision:06d}",
            drawing=drawing,
            shipped_on=shipped_on,
            actor=job.actor.name,
            note=note,
            allocations=allocations,
        )
    )
    for batch, take in allocated:
        task = await job.db.scalar(
            select(Task).where(Task.batch_id == batch.id).order_by(Task.sequence.desc()).limit(1)
        )
        await job.station(task.station_id, active=False)
        batch.shipped += take
        trace(
            job,
            batch,
            "ship",
            take,
            note,
            task,
            detail={"number": doc.number, "drawing": drawing, "shippedOn": shipped_on},
        )
    await job.db.flush()
    total = await job.db.scalar(select(func.sum(Line.quantity)).where(Line.order_id == line.order_id))
    shipped = await job.db.scalar(
        select(func.sum(Batch.shipped)).join(Line).where(Line.order_id == line.order_id)
    )
    if total == shipped:
        notes = await job.db.scalars(select(Delivery).join(Line).where(Line.order_id == line.order_id))
        order.delivered = max(
            (
                row.shipped_on
                for row in notes
                if sum(x["quantity"] for x in row.allocations)
                > sum(x["quantity"] for x in row.adjustments or [])
            ),
            default=shipped_on,
        )
    return doc
