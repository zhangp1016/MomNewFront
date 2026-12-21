"""Orders and executions are server transitions. Counts are always positive integer pieces."""

from typing import Annotated, Literal

from pydantic import Field
from sqlalchemy import delete, func, select, update

from ..identity.tables import now
from .context import Action, Job
from .engineering import validate_route
from .fields import Code, Count, Day, Id, Input, Name, Note, ensure
from .handoffs import after_completion, check_claim, require_execution
from .inventory import movement
from .quality import Measurement, inspect, needs_first
from .records import inspection_sources, trace
from .resources import available
from .shipping import issue_note
from .tables import (
    Asset,
    Batch,
    Customer,
    Line,
    Order,
    OrderDraft,
    Product,
    Resource,
    Task,
    Trace,
    Usage,
    Version,
)


class Item(Input):
    productId: Id
    quantity: Count


class Plan(Action):
    reference: Name | None = None
    planStart: Day | None = None
    planEnd: Day | None = None
    forecast: Day | None = None

    def apply_plan(self, order, actor):
        for key, field in (
            ("reference", "reference"),
            ("planStart", "plan_start"),
            ("planEnd", "plan_end"),
            ("forecast", "forecast"),
        ):
            if key in self.model_fields_set:
                setattr(order, field, getattr(self, key))
        if order.plan_start and order.plan_end:
            ensure(order.plan_start <= order.plan_end, "invalid_plan")
        order.planner = actor.name


async def private_draft(job, key):
    ensure(job.actor.stations is None, "order_scope", 403)
    draft = await job.get(OrderDraft, key)
    ensure(draft.author_id == job.actor.person_id, "not_found", 404)
    return draft


class DraftItem(Input):
    productId: Id | None = None
    quantity: Count | None = None


class SaveDraft(Plan):
    right = "orders.plan"
    kind: Literal["order.draft"]
    draftId: Id | None = None
    number: Code | None = None
    customer: Name | None = None
    due: Day | None = None
    note: Note = ""
    items: Annotated[list[DraftItem], Field(max_length=50)]

    async def execute(self, job):
        ensure(job.actor.stations is None, "order_scope", 403)
        draft = (
            await private_draft(job, self.draftId)
            if self.draftId
            else OrderDraft(workshop_id=job.shop, author_id=job.actor.person_id)
        )
        for item in self.items:
            if item.productId:
                await job.get(Product, item.productId)
        draft.saved_at = now()
        draft.payload = self.model_dump(exclude={"kind", "draftId"})
        await job.put(draft)
        return draft.id, "暂存个人订单草稿"


class DeleteDraft(Action):
    right = "orders.plan"
    kind: Literal["order.discard"]
    id: Id

    async def execute(self, job):
        await job.db.delete(await private_draft(job, self.id))
        return self.id, "删除个人订单草稿"


class CreateOrder(Plan):
    right = "orders.plan"
    kind: Literal["order.create"]
    number: Code
    customer: Name
    due: Day
    note: Note = ""
    items: Annotated[list[Item], Field(min_length=1, max_length=50)]
    draftId: Id | None = None

    async def execute(self, job: Job):
        ensure(job.actor.stations is None, "order_scope", 403)
        if self.draftId:
            await job.db.delete(await private_draft(job, self.draftId))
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
        self.apply_plan(order, job.actor)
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
    ensure(not (await job.get(Order, order_id)).cancel_reason, "order_closed")
    if job.actor.stations is None:
        return
    stations = list(
        await job.db.scalars(select(Task.station_id).join(Batch).join(Line).where(Line.order_id == order_id))
    )
    ensure(stations and all(job.actor.can_view_station(sid) for sid in stations), "order_scope", 403)


class UpdateOrder(Plan):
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
        self.apply_plan(order, job.actor)
        return order.id, f"{order.number} · 更新交期 {self.due}"


async def steps(job: Job, batch: Batch, version: Version, *, start=0):
    for index, step in enumerate(version.operations):
        if index < start:
            continue
        requirements = []
        for req in step["requirements"]:
            # A redirected part keeps its original blank. Tools and gauges must be checked out anew.
            if batch.purpose == "rework" and (await job.get(Resource, req["resourceId"])).kind == "material":
                continue
            amount = req["quantity"] * (batch.quantity if req.get("perPiece") else 1)
            ensure(amount <= 10000000, "requirement_limit")
            requirements.append({**req, "quantity": amount})
        job.db.add(
            Task(
                workshop_id=job.shop,
                batch_id=batch.id,
                sequence=index,
                name=step["name"],
                operation_id=step["id"],
                station_id=step["stationId"],
                state="waiting" if index > start else "ready",
                requirements=requirements,
            )
        )


async def published(job: Job, line: Line, version_id: str):
    version = await job.get(Version, version_id)
    ensure(version.product_id == line.product_id and version.state == "published", "version_required")
    product = await job.get(Product, line.product_id)
    ensure(product.active, "product_disabled")
    if product.current_drawing:
        from .tables import FileRevision

        ensure(
            product.current_drawing == version.drawing
            and await job.db.scalar(
                select(FileRevision.id).where(
                    FileRevision.product_id == product.id,
                    FileRevision.id.in_(version.file_ids),
                    FileRevision.kind == "drawing",
                    FileRevision.version == product.current_drawing,
                )
            ),
            "drawing_outdated",
        )
    await validate_route(job, version.operations)
    return version


class OpeningBalance(Input):
    operationId: Id
    voucher: Name
    source: Name
    confirmed: bool


class Dispatch(Action):
    right = "orders.plan"
    kind: Literal["batch.dispatch"]
    lineId: Id
    versionId: Id
    number: Code
    quantity: Count
    firstArticle: bool = False
    opening: OpeningBalance | None = None

    async def execute(self, job: Job):
        line = await job.get(Line, self.lineId)
        await check_order(job, line.order_id)
        version = await published(job, line, self.versionId)
        total = await job.db.scalar(
            select(func.sum(Batch.quantity)).where(
                Batch.line_id == line.id, Batch.withdrawn.is_(None), Batch.purpose.is_(None)
            )
        )
        ensure((total or 0) + self.quantity <= line.quantity, "over_allocated")
        opening = None
        if self.opening:
            # The original paper ticket remains the evidence for earlier steps.
            ensure(job.actor.stations is None and "workshop.edit" in job.actor.grants, "access_denied", 403)
            start = next(
                (i for i, op in enumerate(version.operations) if op["id"] == self.opening.operationId), -1
            )
            ensure(start > 0 and self.opening.confirmed, "opening_step", 422)
            opening = dict(
                sequence=start,
                step=version.operations[start]["name"],
                voucher=self.opening.voucher,
                source=self.opening.source,
                operator=job.actor.name,
                date=job.actor.business_date,
            )
        batch = await job.put(
            Batch(
                workshop_id=job.shop,
                number=self.number,
                line_id=line.id,
                version_id=version.id,
                quantity=self.quantity,
                opening=opening,
                first_article="pending" if opening or self.firstArticle or needs_first(version) else None,
            )
        )
        await steps(job, batch, version, start=batch.entry_sequence)
        if opening:
            trace(job, batch, "opening", self.quantity, opening["voucher"], detail=opening)
        else:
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
        ensure(
            not batch.withdrawn and not batch.purpose and not batch.opening and not batch.technical_hold,
            "batch_locked",
        )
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
        from .programs import invalidate
        from .tables import ProgramIssue

        # Replanning replaces unstarted task IDs. Preserve the old hand-off as a revoked snapshot.
        await invalidate(
            job,
            ProgramIssue.task_id.in_(select(Task.id).where(Task.batch_id == batch.id)),
            "批次换版，旧工序失效",
        )
        await job.db.execute(delete(Task).where(Task.batch_id == batch.id))
        batch.version_id = version.id
        if needs_first(version):
            batch.first_article = "pending"
        await steps(job, batch, version)
        trace(job, batch, "change", batch.quantity, f"{old.version} → {version.version} · {self.reason}")
        return batch.id, f"换版 {batch.number} · {old.version} → {version.version}"


class TechnicalDecision(Action):
    right = "changes.manage"
    kind: Literal["batch.technical"]
    id: Id
    action: Literal["hold", "retain", "release"]
    note: Name

    async def execute(self, job):
        batch = await job.get(Batch, self.id)
        line = await job.get(Line, batch.line_id)
        await check_order(job, line.order_id)
        ensure(
            not batch.withdrawn
            and batch.shipped < batch.eligible
            and bool(batch.technical_hold) == (self.action == "release"),
            "invalid_state",
        )
        batch.technical_hold = self.note if self.action == "hold" else None
        label = {"hold": "技术暂停", "release": "解除技术暂停", "retain": "维持原版"}[self.action]
        version = await job.get(Version, batch.version_id)
        trace(
            job,
            batch,
            "technical." + self.action,
            batch.eligible - batch.shipped,
            f"图版 {version.drawing} · {self.note}"[:240],
        )
        return batch.id, f"{batch.number} · {label} · {self.note}"


async def scoped_task(job: Job, task_id: str, allow_hold=False):
    task = await job.get(Task, task_id)
    await job.station(task.station_id)
    batch = await job.get(Batch, task.batch_id)
    ensure(allow_hold or not batch.technical_hold, "technical_hold")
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
        task, batch = await scoped_task(job, self.id, allow_hold=self.action == "block")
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
        if spec.kind == "material" or spec.consumable:
            asset.balance -= self.quantity
        use = await job.put(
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
        if spec.kind == "material" or spec.consumable:
            movement(job, asset, "issue", -self.quantity, use.reason, use)
        trace(
            job,
            batch,
            "use",
            self.quantity,
            asset.code + " · " + spec.name,
            task,
            detail={"unit": spec.unit, "usageId": use.id},
        )
        return task.id, f"领用 {asset.code} · {self.quantity} {spec.unit}"


class ReturnAsset(Action):
    right = "tasks.read"
    kind: Literal["task.return"]
    id: Id
    usageId: Id
    replacementId: Id | None = None
    note: Name

    async def execute(self, job):
        task, batch = await scoped_task(job, self.id, allow_hold=not self.replacementId)
        await require_execution(job, task)
        owns(job, task)
        ensure(task.state in ("running", "blocked"), "invalid_state")
        use = await job.get(Usage, self.usageId)
        ensure(use.task_id == task.id and not use.ended_at, "invalid_asset")
        old = await job.get(Asset, use.asset_id)
        spec = await job.get(Resource, old.resource_id)
        ensure(spec.kind != "material" and not spec.consumable, "stock_consumed")
        action, description = "return", "归还 " + old.code
        if self.replacementId:
            new = await job.get(Asset, self.replacementId)
            ensure(new.id != old.id, "invalid_asset")
            await available(job, new, spec, task.station_id, 1)
            job.db.add(
                Usage(
                    workshop_id=job.shop,
                    task_id=task.id,
                    asset_id=new.id,
                    asset_code=new.code,
                    source=new.source,
                    quantity=1,
                    unit=spec.unit,
                    reason=f"换用 {old.code} → {new.code} · {self.note}",
                )
            )
            action, description = "replace", f"换用 {old.code} → {new.code}"
        use.ended_at = now()
        trace(job, batch, action, 1, f"{description} · {self.note}", task)
        return task.id, f"{batch.number} · {description} · {self.note}"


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
        if batch.first_article == "pending":
            ensure(
                task.sequence == batch.entry_sequence and task.done == 0 and self.quantity == 1,
                "first_required",
            )
        amounts = {}
        rows = await job.db.execute(
            select(Asset, Usage, Resource)
            .select_from(Usage)
            .join(Asset, Usage.asset_id == Asset.id)
            .join(Resource, Resource.id == Asset.resource_id)
            # Stock remains consumed for this operation during rework. Returned
            # gauges, machines and tools must be checked out again.
            .where(
                Usage.task_id == task.id,
                Usage.ended_at.is_(None) | (Resource.kind == "material") | Resource.consumable,
            )
        )
        for asset, use, spec in rows:
            if spec.kind == "gauge":
                ensure(asset.valid_until and asset.valid_until >= job.actor.business_date, "gauge_overdue")
            amounts[spec.id] = amounts.get(spec.id, 0) + use.quantity - use.returned
        for req in task.requirements:
            required = req["quantity"]
            if req.get("perPiece"):
                # Dispatch snapshots the whole lot; partial reports need only the
                # cumulative quantity. Existing issues still count after rework.
                required = required // batch.quantity * (task.done + self.quantity)
            ensure(amounts.get(req["resourceId"], 0) >= required, "missing_resources")
        task.done += self.quantity
        trace(job, batch, "report", self.quantity, self.note, task)
        if task.done == batch.quantity and batch.first_article != "pending":
            await finish_step(job, batch, task)
        return task.id, f"报工 {batch.number} · {task.name} · {self.quantity} 件"


async def finish_step(job: Job, batch: Batch, task: Task):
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


class CreateDelivery(Action):
    right = "deliveries.create"
    kind: Literal["delivery.create"]
    number: Code | None = None
    lineId: Id
    drawing: Name
    quantity: Count
    shippedOn: Day | None = None
    note: Note = ""

    async def execute(self, job):
        line = await job.get(Line, self.lineId)
        await check_order(job, line.order_id)
        doc = await issue_note(job, line, self.drawing, self.quantity, self.number, self.shippedOn, self.note)
        return doc.id, f"交付单 {doc.number} · 图版 {self.drawing} · {self.quantity} 件"


class Disposition(Action):
    kind: Literal["batch.decide"]
    id: Id
    action: Literal["pass", "rework", "scrap", "freeze", "unfreeze", "release", "ship"]
    reworkTaskId: Id | None = None
    number: Code | None = None
    shippedOn: Day | None = None
    measurements: Annotated[list[Measurement], Field(max_length=30)] = Field(default_factory=list)
    quantity: Count
    note: Note = ""

    @property
    def right(self):
        return "deliveries.create" if self.action == "ship" else "quality.decide"

    async def execute(self, job: Job):
        batch = await job.get(Batch, self.id)
        ensure(not batch.withdrawn, "batch_locked")
        ensure(not self.reworkTaskId or self.action == "rework", "invalid_state", 422)
        ensure(not batch.technical_hold or self.action == "freeze", "technical_hold")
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
        ensure(not self.measurements or self.action in ("pass", "rework", "scrap"), "invalid_state", 422)
        measurements, review = None, {}
        if self.action in ("pass", "rework", "scrap", "release"):
            measurements, review = await inspect(
                job,
                task,
                batch,
                "release" if self.action == "release" else "final",
                n,
                self.measurements,
                self.action in ("pass", "release"),
            )
        ensure(self.action == "ship" or not (self.number or self.shippedOn), "invalid_state", 422)
        detail = None
        if self.action in ("pass", "rework", "scrap"):
            ensure(
                task.state == "pendingInspection" and n <= batch.eligible - batch.good, "excess_inspection"
            )
            detail = await inspection_sources(job, task, n)
            if batch.purpose == "rework":
                detail.update(rechecked=n, originId=batch.origin_id)
            if self.action != "pass":
                ensure(self.note, "reason_required", 422)
            if self.action == "pass":
                batch.good += n
            elif self.action == "scrap":
                batch.scrapped += n
            elif self.reworkTaskId:
                from .exceptions import redirect

                following = await redirect(job, batch, self.reworkTaskId, n, self.note)
                batch.diverted += n
                detail.update(childId=following.id, childNo=following.number)
            else:
                # Older clients only support repeating the last step, without a separate lot.
                task.done -= n
                task.state = "ready"
                task.operator_id = None
            if batch.good == batch.eligible and task.state == "pendingInspection":
                task.state = "completed"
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
            version = await job.get(Version, batch.version_id)
            doc = await issue_note(
                job, line, version.drawing, n, self.number, self.shippedOn, self.note, only=batch
            )
            return batch.id, f"交付单 {doc.number} · {batch.number} · {n} 件"
        trace(job, batch, self.action, n, self.note, task, measurements, {**(detail or {}), **review} or None)
        label = {
            "pass": "检验合格",
            "rework": "返工",
            "scrap": "报废确认",
            "freeze": "冻结",
            "unfreeze": "解除冻结",
            "release": "放行",
            "ship": "交付",
        }[self.action]
        return batch.id, f"{batch.number} · {label} {n} 件"
