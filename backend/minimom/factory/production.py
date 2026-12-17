"""Orders and executions are server transitions. Counts are always positive integer pieces."""

from decimal import Decimal
from typing import Annotated, Literal

from pydantic import Field
from sqlalchemy import delete, func, select, update

from ..identity.tables import now
from .context import Action, Job
from .engineering import validate_route
from .fields import Code, Count, Day, Id, Input, Name, Note, ensure
from .handoffs import after_completion, check_claim, require_execution
from .records import trace
from .resources import available
from .tables import Asset, Batch, Customer, Line, Order, Product, Resource, Task, Trace, Usage, Version


class Item(Input):
    productId: Id
    quantity: Count


class CreateOrder(Action):
    right = "orders.plan"
    kind: Literal["order.create"]
    number: Code
    customer: Name
    due: Day
    note: Note = ""
    items: Annotated[list[Item], Field(min_length=1, max_length=50)]

    async def execute(self, job: Job):
        ensure(job.actor.stations is None, "order_scope", 403)
        customer = await job.db.scalar(
            select(Customer).where(Customer.workshop_id == job.shop, Customer.name == self.customer)
        )
        if not customer:
            customer = await job.put(Customer(workshop_id=job.shop, name=self.customer))
        order = await job.put(
            Order(
                workshop_id=job.shop,
                number=self.number,
                customer_id=customer.id,
                due=self.due,
                registered=job.actor.business_date,
                note=self.note,
            )
        )
        for index, item in enumerate(self.items):
            product = await job.get(Product, item.productId)
            ensure(product.active, "product_disabled")
            job.db.add(
                Line(
                    workshop_id=job.shop,
                    order_id=order.id,
                    product_id=product.id,
                    product_name=product.name,
                    quantity=item.quantity,
                    position=index,
                )
            )
        return order.id, f"登记订单 {self.number} · {self.customer} · {len(self.items)} 行"


async def check_order(job: Job, order_id: str):
    if job.actor.stations is None:
        return
    stations = list(
        await job.db.scalars(select(Task.station_id).join(Batch).join(Line).where(Line.order_id == order_id))
    )
    ensure(stations and all(job.actor.can_view_station(sid) for sid in stations), "order_scope", 403)


class UpdateOrder(Action):
    right = "orders.plan"
    kind: Literal["order.update"]
    id: Id
    due: Day
    note: Note = ""

    async def execute(self, job: Job):
        order = await job.get(Order, self.id)
        await check_order(job, order.id)
        ensure(not order.delivered, "order_closed")
        order.due = self.due
        order.note = self.note
        return order.id, f"{order.number} · 更新交期 {self.due}"


async def steps(job: Job, batch: Batch, version: Version):
    for index, step in enumerate(version.operations):
        job.db.add(
            Task(
                workshop_id=job.shop,
                batch_id=batch.id,
                sequence=index,
                name=step["name"],
                operation_id=step["id"],
                station_id=step["stationId"],
                state="waiting" if index else "ready",
                requirements=step["requirements"],
            )
        )


async def published(job: Job, line: Line, version_id: str):
    version = await job.get(Version, version_id)
    ensure(version.product_id == line.product_id and version.state == "published", "version_required")
    ensure((await job.get(Product, line.product_id)).active, "product_disabled")
    await validate_route(job, version.operations)
    return version


class Dispatch(Action):
    right = "orders.plan"
    kind: Literal["batch.dispatch"]
    lineId: Id
    versionId: Id
    number: Code
    quantity: Count

    async def execute(self, job: Job):
        line = await job.get(Line, self.lineId)
        await check_order(job, line.order_id)
        version = await published(job, line, self.versionId)
        total = await job.db.scalar(select(func.sum(Batch.quantity)).where(Batch.line_id == line.id))
        ensure((total or 0) + self.quantity <= line.quantity, "over_allocated")
        batch = await job.put(
            Batch(
                workshop_id=job.shop,
                number=self.number,
                line_id=line.id,
                version_id=version.id,
                quantity=self.quantity,
            )
        )
        await steps(job, batch, version)
        trace(job, batch, "dispatch", self.quantity, version.version + " · " + version.drawing)
        return batch.id, f"下达 {self.number} · {version.version} · {self.quantity} 件"


class ChangeVersion(Action):
    right = "changes.manage"
    kind: Literal["batch.change"]
    id: Id
    versionId: Id
    reason: Name

    async def execute(self, job: Job):
        batch = await job.get(Batch, self.id)
        line = await job.get(Line, batch.line_id)
        await check_order(job, line.order_id)
        version = await published(job, line, self.versionId)
        old = await job.get(Version, batch.version_id)
        started = await job.db.scalar(
            select(Task.id).where(
                Task.batch_id == batch.id,
                (Task.state.not_in(["ready", "waiting"])) | (Task.operator_id.is_not(None)) | (Task.done > 0),
            )
        )
        history = await job.db.scalar(
            select(Trace.id).where(Trace.batch_id == batch.id, Trace.task_id.is_not(None))
        )
        ensure(not started and not history and version.id != old.id, "batch_locked")
        await job.db.execute(delete(Task).where(Task.batch_id == batch.id))
        batch.version_id = version.id
        await steps(job, batch, version)
        trace(job, batch, "change", batch.quantity, f"{old.version} → {version.version} · {self.reason}")
        return batch.id, f"换版 {batch.number} · {old.version} → {version.version}"


async def scoped_task(job: Job, task_id: str):
    task = await job.get(Task, task_id)
    await job.station(task.station_id)
    batch = await job.get(Batch, task.batch_id)
    return task, batch


def owns(job: Job, task: Task):
    ensure(task.operator_id == job.actor.person_id, "not_operator", 403)


class AssignTask(Action):
    right = "tasks.assign"
    kind: Literal["task.assign"]
    id: Id
    personId: Id
    note: Note = ""

    async def execute(self, job: Job):
        task, batch = await scoped_task(job, self.id)
        ensure(task.state in ("ready", "running", "blocked"), "invalid_state")
        person = await job.operator(self.personId, task.station_id)
        action = "handover" if task.operator_id else "assign"
        if action == "handover":
            ensure(self.note and self.personId != task.operator_id, "reason_required", 422)
        task.operator_id = self.personId
        trace(job, batch, action, 0, (person.name + " · " + self.note)[:240], task)
        return task.id, f"{batch.number} · {task.name} → {person.name}"


class TaskAction(Action):
    right = "tasks.read"
    kind: Literal["task.act"]
    received: Count | None = None
    action: Literal["claim", "block", "resume"]
    id: Id
    note: Note = ""

    async def execute(self, job: Job):
        task, batch = await scoped_task(job, self.id)
        await require_execution(job, task)
        if self.action == "claim":
            await check_claim(job, task, batch, self.received, self.note)
            ensure(task.state == "ready", "already_claimed")
            ensure(task.operator_id in (None, job.actor.person_id), "not_operator", 403)
            other = await job.db.scalar(
                select(Task.id).where(
                    Task.station_id == task.station_id, Task.state.in_(["running", "blocked"])
                )
            )
            ensure(not other, "station_busy")
            task.operator_id = job.actor.person_id
            task.state = "running"
        else:
            owns(job, task)
            ensure(self.note, "reason_required", 422)
            if self.action == "block":
                ensure(task.state == "running", "invalid_state")
                task.state = "blocked"
            else:
                ensure(task.state == "blocked", "invalid_state")
                task.state = "running"
        trace(job, batch, self.action, 0, self.note, task)
        label = {"claim": "领取", "block": "暂停", "resume": "恢复"}[self.action]
        return task.id, f"{label} {batch.number} · {task.name}"


class UseAsset(Action):
    right = "tasks.read"
    kind: Literal["task.use"]
    id: Id
    assetId: Id
    quantity: Count
    note: Note = ""

    async def execute(self, job: Job):
        task, batch = await scoped_task(job, self.id)
        await require_execution(job, task)
        owns(job, task)
        ensure(task.state == "running", "invalid_state")
        asset = await job.get(Asset, self.assetId)
        spec = await job.get(Resource, asset.resource_id)
        await available(job, asset, spec, task.station_id, self.quantity)
        if spec.kind == "material":
            asset.balance -= self.quantity
        job.db.add(
            Usage(
                workshop_id=job.shop,
                task_id=task.id,
                asset_id=asset.id,
                asset_code=asset.code,
                source=asset.source,
                quantity=self.quantity,
                unit=spec.unit,
                reason=self.note or "现场领用",
            )
        )
        trace(job, batch, "use", self.quantity, asset.code + " · " + spec.name, task)
        return task.id, f"领用 {asset.code} · {self.quantity} {spec.unit}"


class Report(Action):
    right = "tasks.read"
    kind: Literal["task.report"]
    id: Id
    quantity: Count
    note: Note = ""

    async def execute(self, job: Job):
        task, batch = await scoped_task(job, self.id)
        await require_execution(job, task)
        owns(job, task)
        ensure(task.state == "running", "invalid_state")
        ensure(self.quantity + task.done <= batch.quantity, "excess_report")
        amounts = {}
        rows = await job.db.execute(
            select(Asset, Usage, Resource)
            .select_from(Usage)
            .join(Asset, Usage.asset_id == Asset.id)
            .join(Resource, Resource.id == Asset.resource_id)
            # Stock remains consumed for this operation during rework. Returned
            # gauges, machines and tools must be checked out again.
            .where(Usage.task_id == task.id, Usage.ended_at.is_(None) | (Resource.kind == "material"))
        )
        for asset, use, spec in rows:
            if spec.kind == "gauge":
                ensure(asset.valid_until and asset.valid_until >= job.actor.business_date, "gauge_overdue")
            amounts[spec.id] = amounts.get(spec.id, 0) + use.quantity
        for req in task.requirements:
            ensure(amounts.get(req["resourceId"], 0) >= req["quantity"], "missing_resources")
        task.done += self.quantity
        trace(job, batch, "report", self.quantity, self.note, task)
        if task.done == batch.quantity:
            await job.db.execute(
                update(Usage).where(Usage.task_id == task.id, Usage.ended_at.is_(None)).values(ended_at=now())
            )
            following = await job.db.scalar(
                select(Task).where(Task.batch_id == batch.id, Task.sequence == task.sequence + 1)
            )
            if following:
                task.state = "completed"
                await after_completion(job, batch, task, following)
            else:
                task.state = "pendingInspection"
        return task.id, f"报工 {batch.number} · {task.name} · {self.quantity} 件"


# Preserve the precision the inspector entered, including trailing zeros.
Reading = Annotated[str, Field(pattern=r"^-?[0-9]{1,10}(\.[0-9]{1,9})?$")]


class Measurement(Input):
    feature: Name
    value: Reading
    unit: Code
    lower: Reading | None = None
    upper: Reading | None = None
    gaugeId: Id | None = None

    async def capture(self, job: Job, task: Task, passing: bool):
        lo = Decimal(self.lower) if self.lower is not None else None
        hi = Decimal(self.upper) if self.upper is not None else None
        ensure(lo is None or hi is None or lo <= hi, "invalid_limits", 422)
        value = Decimal(self.value)
        out = (lo is not None and value < lo) or (hi is not None and value > hi)
        ensure(not passing or not out, "out_of_tolerance")
        record = {**self.model_dump(exclude_none=True), "outside": out}
        if self.gaugeId:
            gauge = await job.get(Asset, self.gaugeId)
            spec = await job.get(Resource, gauge.resource_id)
            ensure(spec.kind == "gauge", "not_a_gauge", 422)
            await available(job, gauge, spec, task.station_id, 1)
            record.update(gaugeCode=gauge.code, validUntil=gauge.valid_until)
        return record


class Disposition(Action):
    kind: Literal["batch.decide"]
    id: Id
    action: Literal["pass", "rework", "freeze", "unfreeze", "release", "ship"]
    measurements: Annotated[list[Measurement], Field(max_length=30)] = Field(default_factory=list)
    quantity: Count
    note: Note = ""

    @property
    def right(self):
        return "deliveries.create" if self.action == "ship" else "quality.decide"

    async def execute(self, job: Job):
        batch = await job.get(Batch, self.id)
        line = await job.get(Line, batch.line_id)
        if self.action == "ship":
            await check_order(job, line.order_id)
        task = await job.db.scalar(
            select(Task).where(Task.batch_id == batch.id).order_by(Task.sequence.desc()).limit(1)
        )
        # Completed work can still need a release, a hold or shipment after the
        # physical station is retired. Its original area/permission still applies.
        await job.station(task.station_id, active=self.action in ("pass", "rework"))
        n = self.quantity
        ensure(not self.measurements or self.action in ("pass", "rework"), "invalid_state", 422)
        measurements = [await m.capture(job, task, self.action == "pass") for m in self.measurements]
        if self.action in ("pass", "rework"):
            ensure(task.state == "pendingInspection" and n <= task.done - batch.good, "excess_inspection")
            if self.action == "pass":
                batch.good += n
                if batch.good == batch.quantity:
                    task.state = "completed"
            else:
                ensure(self.note, "reason_required", 422)
                task.done -= n
                task.state = "ready"
                task.operator_id = None
        elif self.action == "freeze":
            ensure(self.note, "reason_required", 422)
            ensure(n <= batch.good - batch.frozen - batch.shipped, "excess_freeze")
            batch.frozen += n
            batch.released = min(batch.released, batch.good - batch.frozen)
        elif self.action == "unfreeze":
            ensure(self.note, "reason_required", 422)
            ensure(n <= batch.frozen, "excess_unfreeze")
            batch.frozen -= n
        elif self.action == "release":
            ensure(n <= batch.good - batch.frozen - batch.released, "excess_release")
            batch.released += n
        else:
            ensure(n <= batch.released - batch.shipped, "excess_delivery")
            batch.shipped += n
            await job.db.flush()
            total = await job.db.scalar(select(func.sum(Line.quantity)).where(Line.order_id == line.order_id))
            shipped = await job.db.scalar(
                select(func.sum(Batch.shipped)).join(Line).where(Line.order_id == line.order_id)
            )
            if shipped == total:
                order = await job.get(Order, line.order_id)
                order.delivered = job.actor.business_date
        trace(job, batch, self.action, n, self.note, task, measurements or None)
        label = {
            "pass": "检验合格",
            "rework": "返工",
            "freeze": "冻结",
            "unfreeze": "解除冻结",
            "release": "放行",
            "ship": "交付",
        }[self.action]
        return batch.id, f"{batch.number} · {label} {n} 件"
