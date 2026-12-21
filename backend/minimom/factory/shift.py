"""Compare paper shift totals with a window of the immutable production ledger."""

from datetime import date, datetime, time, timedelta
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

from pydantic import Field
from sqlalchemy import case, func, select

from ..identity.tables import now
from .context import Action, Job, iso
from .fields import Day, Id, Input, Note, ensure
from .tables import Batch, Line, Order, ShiftReport, Trace

TimeText = Annotated[str, Field(pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")]
SignedCount = Annotated[int, Field(ge=-1_000_000_000_000, le=1_000_000_000_000)]

# One occurrence per action. A replacement has a source and target event. Count only the target.
ACTIONS = (
    "report",
    "report.correct",
    "first.reject",
    "pass",
    "scrap",
    "rework",
    "replacement",
    "opening",
    "transfer.send",
    "transfer.receive",
    "transfer.difference",
    "transfer.resolve",
    "ship",
    "delivery.return",
    "delivery.correct",
)


class Window(Input):
    day: Day
    start: TimeText
    end: TimeText

    @property
    def slot(self):
        return f"{self.start}-{self.end}"

    def period(self, actor):
        ensure("orders.detail" in actor.grants and actor.stations is None, "order_scope", 403)
        zone = ZoneInfo(actor.timezone)
        d = date.fromisoformat(self.day)
        ensure("1970-01-01" <= self.day <= actor.business_date, "shift_date", 422)
        left = datetime.combine(d, time.fromisoformat(self.start), zone)
        right = datetime.combine(
            d + timedelta(days=int(self.end <= self.start)), time.fromisoformat(self.end), zone
        )
        ensure(left.timestamp() <= now() and left.timestamp() < right.timestamp(), "shift_date", 422)
        return int(left.timestamp()), int(right.timestamp())

    def filters(self, actor):
        start, end = self.period(actor)
        return (
            Trace.workshop_id == actor.workshop_id,
            Trace.recorded_at >= start,
            Trace.recorded_at < end,
            Trace.action.in_(ACTIONS),
        )

    async def totals(self, db, actor):
        result = await db.execute(
            select(Trace.action, func.sum(Trace.quantity), func.count(Trace.id))
            .where(*self.filters(actor))
            .group_by(Trace.action)
        )
        sums = {k: 0 for k in ACTIONS}
        count = 0
        for key, amount, rows in result:
            sums[key] = int(amount)
            count += rows
        return dict(
            events=count,
            byAction=sums,
            netReported=sums["report"] - sums["report.correct"],
            netShipped=sums["ship"] - sums["delivery.return"] - sums["delivery.correct"],
        )


class ShiftPage(Window):
    page: Annotated[int, Field(ge=1, le=100000)] = 1
    focus: Literal["all", "reports", "shipments", "exceptions", "handover", "orders"] = "all"
    orderId: Id | None = None

    async def ledger(self, db, actor):
        filters = [
            *self.filters(actor),
            Batch.workshop_id == actor.workshop_id,
            Order.workshop_id == actor.workshop_id,
        ]
        if self.orderId:
            filters.append(Order.id == self.orderId)
        if self.focus not in ("orders", "all"):
            filters.append(Trace.action.in_(GROUPS[self.focus]))
        offset = 30 * (self.page - 1)
        ledger = (
            select(Trace)
            .select_from(Trace)
            .join(Batch, Batch.id == Trace.batch_id)
            .join(Line, Line.id == Batch.line_id)
            .join(Order, Order.id == Line.order_id)
            .where(*filters)
        )
        if self.focus == "orders":

            def net(positive, *negative):
                return func.sum(
                    case(
                        (Trace.action == positive, Trace.quantity),
                        (Trace.action.in_(negative), -Trace.quantity),
                        else_=0,
                    )
                )

            statement = ledger.with_only_columns(
                Order.id,
                Order.number,
                func.count(Trace.id),
                net("report", "report.correct"),
                net("ship", "delivery.return", "delivery.correct"),
                func.sum(case((Trace.action.in_(GROUPS["exceptions"]), 1), else_=0)),
            ).group_by(Order.id, Order.number)
            matched = await db.scalar(select(func.count()).select_from(statement.subquery()))
            data = await db.execute(statement.order_by(Order.number, Order.id).limit(30).offset(offset))
            return matched, [
                dict(
                    orderId=oid,
                    order=name,
                    events=events,
                    netReported=int(r),
                    netShipped=int(s),
                    exceptions=int(e),
                )
                for oid, name, events, r, s, e in data
            ]
        matched = await db.scalar(ledger.with_only_columns(func.count(Trace.id)))
        rows = await db.execute(
            ledger.add_columns(Batch.number, Order.number, Line.product_name)
            .order_by(Trace.recorded_at.desc(), Trace.revision.desc(), Trace.id.desc())
            .limit(30)
            .offset(offset)
        )
        return matched, [
            dict(
                order=number,
                batch=batch,
                product=product,
                action=r.action,
                quantity=r.quantity,
                actor=r.operator_name,
                at=iso(r.recorded_at),
                note=r.note,
                document=(r.detail or {}).get("number"),
                origin=(r.detail or {}).get("originNo"),
                revision=r.revision,
            )
            for r, batch, number, product in rows
        ]


GROUPS = {
    "reports": ("report", "report.correct"),
    "shipments": ("ship", "delivery.return", "delivery.correct"),
    "exceptions": (
        "report.correct",
        "first.reject",
        "rework",
        "scrap",
        "replacement",
        "delivery.return",
        "delivery.correct",
        "transfer.difference",
        "transfer.resolve",
    ),
    "handover": (
        "opening",
        "transfer.send",
        "transfer.receive",
        "transfer.difference",
        "transfer.resolve",
    ),
}


async def review_shift(db, actor, revision, query):
    matched, rows = await query.ledger(db, actor)
    signed = await db.scalars(
        select(ShiftReport)
        .where(ShiftReport.day == query.day, ShiftReport.workshop_id == actor.workshop_id)
        .order_by(ShiftReport.revision.desc())
        .limit(30)
    )
    return {
        "revision": revision,
        "totals": await query.totals(db, actor),
        "matched": matched,
        "timezone": actor.timezone,
        "complete": query.period(actor)[1] <= now(),
        "rows": rows,
        "history": [
            dict(
                actor=r.operator_name, at=iso(r.recorded_at), shift=r.shift, revision=r.revision, **r.evidence
            )
            for r in signed
        ],
    }


class ConfirmShift(Action, Window):
    right = "orders.plan"
    kind: Literal["shift.confirm"]
    paperReports: SignedCount
    paperShipments: SignedCount
    note: Note = ""

    async def execute(self, job: Job):
        totals = await self.totals(job.db, job.actor)
        dr = self.paperReports - totals["netReported"]
        ds = self.paperShipments - totals["netShipped"]
        ensure(self.note or not (dr or ds), "shift_reason", 422)
        start, end = self.period(job.actor)
        record = await job.put(
            ShiftReport(
                workshop_id=job.shop,
                operator_id=job.actor.person_id,
                operator_name=job.actor.name,
                day=self.day,
                shift=self.slot,
                revision=job.revision,
                evidence=dict(
                    totals=totals,
                    reportDifference=dr,
                    shipmentDifference=ds,
                    paperReports=self.paperReports,
                    paperShipments=self.paperShipments,
                    note=self.note,
                    start=iso(start),
                    end=iso(end),
                    complete=end <= now(),
                    timezone=job.actor.timezone,
                ),
            )
        )
        return record.id, f"班次核对 {self.day} {self.slot} · 报工差 {dr} 件次 · 交付差 {ds} 件"
