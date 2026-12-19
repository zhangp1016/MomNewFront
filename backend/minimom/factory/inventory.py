"""Balance-changing actions share the same workshop lock and command receipt as production."""

from typing import Annotated, Literal

from pydantic import Field
from sqlalchemy import func, select

from ..identity.tables import now
from .context import Action, Job
from .fields import Count, Id, Name, ensure
from .handoffs import require_execution
from .records import trace
from .tables import Asset, Batch, Resource, StockMove, Task, Usage


def movement(job, asset, action, delta, note, usage=None):
    job.db.add(
        StockMove(
            workshop_id=job.shop,
            asset_id=asset.id,
            usage_id=usage.id if usage else None,
            action=action,
            delta=delta,
            balance=asset.balance,
            actor=job.actor.name,
            note=note[:240],
            revision=job.revision,
        )
    )


class ReturnStock(Action):
    right = "tasks.read"
    kind: Literal["task.refund"]
    id: Id
    usageId: Id
    quantity: Count
    reason: Name

    async def execute(self, job: Job):
        task = await job.get(Task, self.id)
        await require_execution(job, task)
        ensure(task.operator_id == job.actor.person_id, "not_operator", 403)
        use = await job.get(Usage, self.usageId)
        ensure(use.task_id == task.id and self.quantity <= use.quantity - use.returned, "stock_return")
        batch = await job.get(Batch, task.batch_id)
        asset = await job.get(Asset, use.asset_id)
        spec = await job.get(Resource, asset.resource_id)
        ensure(spec.active and asset.active and (spec.kind == "material" or spec.consumable), "invalid_asset")
        station = await job.station(task.station_id)
        ensure(
            asset.station_id in (None, station.id) and asset.area_id in (None, station.area_id),
            "wrong_station",
        )
        # The net issued quantity must still cover reported work, even across multiple stock lots.
        req = next((r for r in task.requirements if r["resourceId"] == spec.id), None)
        if req and task.done:
            issued = await job.db.scalar(
                select(func.sum(Usage.quantity - Usage.returned))
                .join(Asset, Usage.asset_id == Asset.id)
                .where(Usage.task_id == task.id, Asset.resource_id == spec.id)
            )
            minimum = (
                req["quantity"] // batch.quantity * task.done if req.get("perPiece") else req["quantity"]
            )
            ensure(issued - self.quantity >= minimum, "stock_reserved")
        ensure(asset.balance + self.quantity <= 10000000, "stock_limit")
        use.returned += self.quantity
        asset.balance += self.quantity
        if use.returned == use.quantity and not use.ended_at:
            use.ended_at = now()
        movement(job, asset, "return", self.quantity, self.reason, use)
        trace(
            job,
            batch,
            "stock.return",
            self.quantity,
            self.reason,
            task,
            detail={"usageId": use.id, "code": asset.code, "unit": spec.unit},
        )
        return task.id, f"{batch.number} · 退回 {asset.code} {self.quantity} {spec.unit} · {self.reason}"


class StockCount(Action):
    right = "assets.edit"
    kind: Literal["stock.count"]
    id: Id
    balance: Annotated[int, Field(ge=0, le=10000000)]
    reason: Name

    async def execute(self, job):
        a = await job.get(Asset, self.id)
        spec = await job.get(Resource, a.resource_id)
        ensure(a.active and spec.active and (spec.kind == "material" or spec.consumable), "invalid_asset")
        ensure(a.balance != self.balance, "stock_same")
        old = a.balance
        a.balance = self.balance
        movement(job, a, "count", self.balance - old, self.reason)
        return a.id, f"{a.code} · 盘点 {old} → {a.balance} {spec.unit} · {self.reason}"
