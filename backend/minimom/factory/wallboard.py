"""Small read-only projection for attended displays and dedicated factory TVs.

Deliberately omit free text, order/product identities, employees, files and raw device events.
No full workspace, model invocation, production write or machine command is used here.
"""

from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta
from time import time_ns
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Request
from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.orm import aliased

from ..config import API
from ..identity.api import SessionIdentity
from .access import area_order
from .devices import channels
from .fields import Id, ensure
from .observations import status, time_ms
from .protocol_api import adapter_info
from .read import begin
from .tables import (
    Area,
    Batch,
    Factory,
    Handoff,
    Line,
    MachineSample,
    MonitorCase,
    Order,
    Station,
    Task,
    Trace,
)

router = APIRouter(prefix=API + "/workshops/{workshop_id}", tags=["factory"])


async def output_week(db, actor, stations):
    """Count operation units. A correction reduces the day it was recorded, even across midnight."""
    today = date.fromisoformat(actor.business_date)
    zone = ZoneInfo(actor.timezone)
    days = [today - timedelta(days=i) for i in range(6, -2, -1)]
    edges = [int(datetime.combine(day, time.min, zone).timestamp()) for day in days]
    daily = [{"day": day.isoformat(), "reported": 0, "corrected": 0} for day in days[:-1]]
    by_station = {sid: dict(reported=0, corrected=0) for sid in stations}
    # Fixed one-hour fragments are aligned to factory-local midnight. Explicit time
    # boundaries preserve a skipped/repeated hour when a local clock changes.
    hourly = []
    for start, end in zip(edges[-3:-1], edges[-2:], strict=True):
        for left in range(start, end, 3600):
            local = datetime.fromtimestamp(left, zone)
            hourly.append(
                dict(
                    start=left * 1000,
                    end=min(left + 3600, end) * 1000,
                    hour=local.hour,
                    day=local.date().isoformat(),
                    reported=0,
                    corrected=0,
                )
            )
    if stations:
        bucket = case(*[(Trace.recorded_at < end, i) for i, end in enumerate(edges[1:])])
        previous_length = (edges[-2] - edges[-3] + 3599) // 3600
        rows = await db.execute(
            select(
                Task.station_id,
                bucket.label("bucket"),
                case(
                    (
                        Trace.recorded_at >= edges[-2],
                        previous_length + (Trace.recorded_at - edges[-2]) // 3600,
                    ),
                    (Trace.recorded_at >= edges[-3], (Trace.recorded_at - edges[-3]) // 3600),
                    else_=-1,
                ).label("hour_slot"),
                Trace.action,
                func.sum(Trace.quantity),
            )
            .join(Task, Trace.task_id == Task.id)
            .where(
                Trace.workshop_id == actor.workshop_id,
                Task.workshop_id == actor.workshop_id,
                Task.station_id.in_(stations),
                Trace.action.in_(("report", "report.correct")),
                Trace.recorded_at >= edges[0],
                Trace.recorded_at < edges[-1],
            )
            .group_by(Task.station_id, "bucket", "hour_slot", Trace.action)
        )
        for sid, i, hour, action, n in rows:
            field = "reported" if action == "report" else "corrected"
            daily[i][field] += n
            by_station[sid][field] += n
            if hour >= 0:
                hourly[hour][field] += n
    return daily, by_station, hourly


async def delivery(db, actor):
    # Only a factory-wide board can display anonymous factory delivery totals.
    today = actor.business_date
    row = (
        await db.execute(
            select(
                func.count(), func.count().filter(Order.due < today), func.count().filter(Order.due == today)
            ).where(
                Order.workshop_id == actor.workshop_id,
                Order.cancel_reason.is_(None),
                Order.delivered.is_(None),
            )
        )
    ).one()
    return dict(open=row[0], overdue=row[1], today=row[2])


def signal(state, channel, at):
    if not channel:
        return None
    item = status(channel.last_sample, channel.stale_seconds, at)
    item["simulated"] = (adapter_info(state, channel) or {}).get("simulated", False)
    if item["quality"] == "valid":
        item["rpm"] = channel.last_sample.get("rpm")
        item["expiresAt"] = time_ms(item["capturedAt"]) + channel.stale_seconds * 1000
    return item


HISTORY_STEP = 10_000
HISTORY_WIDTH = 60


async def signal_history(db, connected, end):
    """Ten minutes of completed buckets. Keep short alarms, never fill a gap with the previous state."""
    if not connected:
        return {}
    start = end - HISTORY_WIDTH * HISTORY_STEP
    by_id = {c.id: s for s, c in connected.items()}
    strips = {s: ["."] * HISTORY_WIDTH for s in connected}
    speeds = {s: [None] * HISTORY_WIDTH for s in connected}
    stamp = MachineSample.captured_ms
    bucket = (stamp - start) // HISTORY_STEP
    # The order is severity for a mixed bucket, not an estimate of utilization or elapsed time.
    sample_state = MachineSample.sample["state"].as_string()
    state = case(
        {"alarm": 4, "offline": 3, "running": 2, "idle": 1},
        value=sample_state,
        else_=0,
    )
    # Only average observed readings. Missing RPM is different from an explicitly stationary spindle.
    speed = case((sample_state.in_(("running", "idle", "alarm")), MachineSample.sample["rpm"].as_float()))
    rows = await db.execute(
        select(MachineSample.channel_id, bucket.label("slot"), func.max(state), func.avg(speed))
        .where(MachineSample.channel_id.in_(by_id), stamp >= start, stamp < end)
        .group_by(MachineSample.channel_id, "slot")
    )
    for ident, slot, value, rpm in rows:
        sid = by_id[ident]
        strips[sid][slot] = ".IROA"[value]
        if rpm is not None:
            speeds[sid][slot] = round(rpm)
    return {sid: {"history": "".join(cells), "speed": speeds[sid]} for sid, cells in strips.items()}


async def pending_moves(db, factory, stations):
    if not stations:
        return []
    src, dst = aliased(Task), aliased(Task)
    rows = await db.execute(
        select(
            case((src.station_id.in_(stations), src.station_id)).label("visible_origin"),
            case((dst.station_id.in_(stations), dst.station_id)).label("visible_target"),
            Handoff.state,
            func.count(),
        )
        .join_from(Handoff, src, src.id == Handoff.source_id)
        .join_from(Handoff, dst, dst.id == Handoff.target_id)
        .where(
            Handoff.workshop_id == factory,
            Handoff.state != "received",
            or_(src.station_id.in_(stations), dst.station_id.in_(stations)),
        )
        .group_by("visible_origin", "visible_target", Handoff.state)
    )
    return [
        dict(
            state=kind,
            source=stations[a].code if a else None,
            target=stations[b].code if b else None,
            count=n,
        )
        for a, b, kind, n in rows
    ]


async def work_by_station(db, factory, stations):
    """Aggregate before crossing the DB boundary. Do not materialize all open tasks on each TV."""
    work = defaultdict(list)
    if not stations:
        return work
    # Opening balances may start at a later operation (Batch.entry_sequence).
    entry = func.coalesce(Batch.opening["sequence"].as_integer(), 0)
    pending = and_(Task.state == "running", Task.sequence == entry, Batch.first_article == "pending")
    first = and_(pending, Task.done == 1)
    rejected = select(Trace.task_id).where(Trace.workshop_id == factory, Trace.action == "first.reject")
    phase = case(
        (Batch.technical_hold.is_not(None), "technical"),
        (first, "first"),
        (and_(Task.state == "waiting", Handoff.id.is_not(None)), "queued"),
        else_=Task.state,
    )
    rows = await db.execute(
        select(
            Task.station_id,
            Task.state,
            phase.label("phase"),
            func.count().label("n"),
            func.max(Task.done).label("done"),
            func.max(case((pending, 1), else_=0)).label("pending"),
            func.max(case((and_(pending, Task.id.in_(rejected)), 1), else_=0)).label("retest"),
            func.max(Batch.quantity).label("quantity"),
            func.sum(Batch.quantity - Batch.scrapped - Batch.diverted - Batch.good).label("waiting"),
        )
        .join_from(Task, Batch, Batch.id == Task.batch_id)
        .join(Line, Line.id == Batch.line_id)
        .join(Order, Order.id == Line.order_id)
        .outerjoin(Handoff, and_(Handoff.target_id == Task.id, Handoff.state != "received"))
        .where(
            Task.workshop_id == factory,
            Task.station_id.in_(stations),
            Task.state != "completed",
            Batch.withdrawn.is_(None),
            Order.cancel_reason.is_(None),
        )
        .group_by(Task.station_id, Task.state, "phase")
    )
    for row in rows:
        work[row.station_id].append(row)
    return work


def activity(rows):
    counts = Counter()
    for row in rows:
        counts[row.phase] += row.n
    # TaskAction allows only one occupying task (running OR blocked) per station.
    # If a historical import violates the invariant, never mix two batches' quantities.
    active = [r for r in rows if r.state in {"running", "blocked"}]
    current = active[0] if len(active) == 1 and active[0].n == 1 else None
    return {
        "counts": dict(counts),
        "progress": {
            "done": current.done,
            "quantity": current.quantity,
            "kind": current.phase,
            **({"awaitingReport": True} if current.phase == "running" and current.pending else {}),
            **({"retest": True} if current.phase in {"first", "running"} and current.retest else {}),
        }
        if current
        else None,
        "inspection": sum(r.waiting for r in rows if r.phase == "pendingInspection"),
    }


async def project(db, state, actor, area_id, at):
    factory = actor.workshop_id
    if not actor.display_only:
        actor = actor.for_right("tasks.read").for_right("stations.read")
    # A selected session (including a legacy terminal) is a hard ceiling on the selector.
    allowed = [actor.area_id] if actor.area_id else list(actor.areas)
    areas = list(
        await db.scalars(
            select(Area)
            .where(Area.factory_id == factory, Area.active, Area.id.in_(allowed))
            .order_by(*area_order())
        )
    )
    by_id = {a.id: a for a in areas}
    ensure(area_id is None or area_id in by_id, "area_denied", 403)
    whole = actor.factory_wide and not actor.area_id and actor.stations is None
    query = select(Station).where(
        Station.workshop_id == factory,
        Station.active,
        Station.area_id.in_([area_id] if area_id else list(by_id)),
    )
    if actor.stations is not None:
        query = query.where(Station.id.in_(actor.stations))
    rank = {a.id: i for i, a in enumerate(areas)}
    ordered = sorted(await db.scalars(query), key=lambda s: (rank[s.area_id], s.kind == "qc", s.code))
    stations = {s.id: s for s in ordered}
    connected = await channels(db, actor, list(stations))
    history_end = at - at % HISTORY_STEP
    history = await signal_history(db, connected, history_end)
    alerts = dict(
        (
            await db.execute(
                select(MonitorCase.station_id, func.count())
                .where(
                    MonitorCase.workshop_id == factory,
                    MonitorCase.station_id.in_(stations),
                    MonitorCase.state != "closed",
                )
                .group_by(MonitorCase.station_id)
            )
        ).all()
    )
    work = await work_by_station(db, factory, stations)
    daily, by_station, hourly = await output_week(db, actor, stations)
    with_orders = whole and area_id is None and (actor.display_only or "orders.read" in actor.grants)
    return {
        "asOf": at,
        "historyEnd": history_end,
        "timezone": actor.timezone,
        "date": actor.business_date,
        "factory": await db.scalar(select(Factory.name).where(Factory.id == factory)),
        "wide": whole,
        "areaId": area_id,
        "areas": [dict(id=a.id, name=a.name, full=actor.at_area(a.id).area_full) for a in areas],
        "stations": [
            {
                "code": s.code,
                "areaId": s.area_id,
                "kind": s.kind,
                "signal": signal(state, connected.get(s.id), at),
                **history.get(s.id, {"history": None, "speed": None}),
                "week": by_station[s.id],
                "cases": alerts.get(s.id, 0),
                **activity(work[s.id]),
            }
            for s in ordered
        ],
        "transfers": await pending_moves(db, factory, stations),
        "output": daily,
        "hourly": hourly,
        "delivery": await delivery(db, actor) if with_orders else None,
    }


@router.get("/wallboard")
async def wallboard(request: Request, actor: SessionIdentity, workshop_id: str, areaId: Id | None = None):
    ensure(workshop_id == actor.workshop_id, "access_denied", 403)
    ensure(len(request.query_params.multi_items()) == int(areaId is not None), "invalid_query", 422)
    ensure(request.headers.get("X-MiniMOM-Scope"), "scope_required", 428)
    async with request.app.state.database.sessions() as db:
        await begin(db, workshop_id)
        return await project(db, request.app.state, actor, areaId, time_ns() // 1_000_000)
