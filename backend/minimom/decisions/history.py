"""Compare facts known at a fixed instant with later actual events. Never reconstruct a forecast."""

import asyncio
import logging
from collections import defaultdict
from datetime import date, datetime
from zoneinfo import ZoneInfo

from sqlalchemy import delete, select, text
from sqlalchemy.exc import SQLAlchemyError

from ..errors import Problem
from ..factory.read import Book, begin
from ..factory.tables import DecisionProfile, DecisionRecord, Workspace
from ..identity.service import Actor
from ..identity.tables import Workshop, now
from .assumptions import Settings
from .comparison import RULE
from .inputs import Floor
from .solver import schedule


def frozen_rows(floor, results):
    # No source files, conversation text, customer names or original notes in the factory review ledger.
    frozen = []
    for row in results:
        order = floor.orders[row["id"]]
        value = {
            k: row[k]
            for k in (
                "id",
                "number",
                "due",
                "manual",
                "outstanding",
                "available",
                "aim",
                "time",
                "ready",
                "delivery",
                "verdict",
                "latest",
                "gaps",
                "focus",
            )
        }
        value["orderQuantity"] = order.get("quantity")
        value["waitLimits"] = row.get("waitLimits", [])
        value["signals"] = [r["code"] for r in order.get("risks", [])]
        value["queue"] = [
            {k: s[k] for k in ("batch", "name", "source", "minutes", "start", "end", "locked", "quantity")}
            for s in row["steps"]
        ]
        frozen.append(value)
    return frozen


def record_data(floor, cfg, baseline, **extra):
    return dict(
        day=floor.day,
        zone=floor.zone,
        rule=RULE,
        assumptions=cfg.model_dump(),
        rows=frozen_rows(floor, baseline),
        **extra,
    )


def outcomes(ops, zone):
    actual = {}
    for order in ops["orders"]:
        events = sorted(
            (
                e
                for line in order["items"]
                for lot in line["batches"]
                for e in lot["records"]
                if e["kind"] in {"ship", "delivery.return", "delivery.correct"}
            ),
            key=lambda e: e["revision"],
        )
        balance = 0
        first = None
        reopened = False
        for e in events:
            balance += e["quantity"] * (1 if e["kind"] == "ship" else -1)
            if balance >= order["quantity"] and not first:
                first = datetime.fromisoformat(e["at"]).astimezone(ZoneInfo(zone)).date().isoformat()
            if first and balance < order["quantity"]:
                reopened = True
        actual[order["id"]] = dict(
            due=order["due"],
            actual=order.get("deliveredOn"),
            first=first or order.get("deliveredOn"),
            reopened=reopened,
            remaining=order["outstanding"],
            quantity=order.get("quantity"),
        )
    return actual


def days(a, b):
    return (date.fromisoformat(a) - date.fromisoformat(b)).days


def evaluate(row, actual, today):
    result = {
        k: row[k]
        for k in (
            "id",
            "number",
            "due",
            "manual",
            "outstanding",
            "available",
            "aim",
            "ready",
            "delivery",
            "verdict",
            "latest",
            "focus",
            "gaps",
            "signals",
        )
    }
    result["waitLimits"] = row.get("waitLimits", [])
    outcome = actual.get(row["id"])
    if not outcome:
        return {**result, "outcome": "removed"}
    verdict = "pending"
    reason = ""
    if row["aim"] != "dispatch":
        reason = "未记录到货或齐套实绩"
    elif row.get("time"):
        reason = "仅有发运日期，无法核对约定时刻"
    elif row.get("orderQuantity") and row["orderQuantity"] != outcome.get("quantity"):
        reason = "订单数量已变化"
    if reason:
        verdict = "unverified"
    elif outcome["actual"]:
        verdict = "late" if outcome["actual"] > row["due"] else "onTime"
    elif today > row["due"]:
        verdict = "late"
    return {
        **result,
        **{k: outcome[k] for k in ("actual", "first", "reopened", "remaining")},
        "dueNow": outcome["due"],
        "outcome": verdict,
        "exclusion": reason,
        "changed": outcome["due"] != row["due"],
        "lateNow": (outcome["actual"] or today) > outcome["due"],
    }


def score(entries, kind):
    # Order due dates are recorded as calendar dates. No false hour-level accuracy against a date-only result.
    n = len(entries)
    delayed = sum(r["outcome"] == "late" for r in entries)
    known = [r for r in entries if r[kind]]
    warned = [r for r in known if r[kind][:10] > r["due"]]
    hit = sum(r["outcome"] == "late" for r in warned)
    errors = [abs(days(r["actual"], r[kind][:10])) for r in known if r["actual"]]
    return dict(
        total=n,
        delayed=delayed,
        estimated=len(known),
        warned=len(warned),
        hit=hit,
        coverage=round(100 * len(known) / n) if n else None,
        precision=round(100 * hit / len(warned)) if warned else None,
        recall=round(100 * hit / delayed) if delayed else None,
        error=round(sum(errors) / len(errors), 1) if errors else None,
        finished=len(errors),
    )


# Compare both estimates on the same day. Unknown dates never count as correctly predicting "on time".
RESULTS = ("miss", "falseAlarm", "missing", "hit", "ok", "pending", "unverified", "removed")
REASONS = {
    "duration": "工时估计偏差",
    "capacity": "设备或人手变化",
    "material": "物料或工装未齐",
    "quality": "质量或返工",
    "dispatch": "发运时间变化",
    "schedule": "人工调度干预",
    "date": "客户改期",
    "input": "业务数据不完整",
    "other": "其他原因",
}


def classify(row, kind="delivery"):
    if row["outcome"] not in {"onTime", "late"}:
        return row["outcome"]
    estimate = row[kind]
    if not estimate:
        return "missing"
    if estimate[:10] > row["due"]:
        return "hit" if row["outcome"] == "late" else "falseAlarm"
    return "miss" if row["outcome"] == "late" else "ok"


def distribution(rows, kind):
    result = dict.fromkeys(RESULTS, 0)
    for row in rows:
        result[classify(row, kind)] += 1
    return result


def matched(rows):
    both = [r for r in rows if r["manual"] and r["delivery"]]
    return dict(total=len(both), system=score(both, "delivery"), manual=score(both, "manual"))


def case_list(bucket, period, category, offset, notes):
    rows = []
    for row in bucket.values():
        result = classify(row)
        decision = notes.get((row["recordId"], row["id"]))
        if category == "attention" and result not in RESULTS[:3]:
            continue
        if category == "reviewed" and not decision:
            continue
        if category in RESULTS and category != result:
            continue
        rows.append({**row, "system": result, "human": classify(row, "manual"), "review": decision})
    rows.sort(
        key=lambda r: (r["review"] is not None, RESULTS.index(r["system"]), -r["recorded"], r["number"])
    )
    offset = min(offset, max(0, len(rows) - 1) // 8 * 8)
    return dict(days=period, filter=category, offset=offset, total=len(rows), items=rows[offset : offset + 8])


HISTORY_SIZE = 20


def record_slice(rows, offset=0):
    # Bound even the ancillary "recent records" list on a large factory.
    # Score against all frozen rows before paging.
    return dict(
        rows=rows[offset : offset + HISTORY_SIZE], offset=offset, count=len(rows), pageSize=HISTORY_SIZE
    )


def review(records, ops, actor, *, period=1, category="attention", offset=0):
    actual = outcomes(ops, actor.timezone)
    buckets = {1: {}, 3: {}}
    first_warning = {}
    items = []
    interventions = defaultdict(list)
    notes = {}
    snapshots = 0
    for rec in records:
        v = rec.evidence
        if rec.kind == "review":
            notes.setdefault(
                (v["recordId"], v["orderId"]),
                {
                    "by": v["by"],
                    "at": rec.recorded_at,
                    "reason": REASONS[v["reason"]],
                    "then": v["result"],
                    "outcome": v["outcome"],
                },
            )
            continue
        if rec.kind == "shadow":
            snapshots += 1
        saved_rows = v["rows"]
        if rec.kind == "choice":
            choice = v["decision"]
            selected = {choice["focus"]} | {r["id"] for r in choice["effects"]}
            saved_rows = [r for r in saved_rows if r["id"] in selected]
        rows = [evaluate(r, actual, actor.business_date) for r in saved_rows]
        params = v.get("assumptions", {})
        item = dict(
            id=rec.id,
            kind=rec.kind,
            at=rec.recorded_at,
            revision=rec.revision,
            version=rec.profile_version,
            day=v["day"],
            rule=v["rule"],
            zone=v.get("zone", actor.timezone),
            calendar={
                k: params.get(k) for k in ("weekdays", "shifts", "dispatch", "transfer", "first", "release")
            },
            rates=len(params.get("rates", ())),
            estimates=len(params.get("estimates", ())),
            **(record_slice(rows) if rec.kind == "shadow" else {"rows": rows}),
            decision=v.get("decision"),
        )
        if len(items) < 30:
            for r, saved in zip(rows, saved_rows, strict=True):
                if v.get("decision") and r["id"] == v["decision"]["focus"]:
                    r["queue"] = saved.get("queue", [])
            items.append(item)
        if rec.kind == "choice":
            if v["decision"]["answer"] in {"adopt", "adjust"}:
                for selected_row in rows:
                    interventions[selected_row["id"], selected_row["due"]].append((rec.recorded_at, v["day"]))
            continue
        for r in rows:
            d = days(r["due"], v["day"])
            key = (r["id"], r["due"])
            if d in buckets:
                if key not in buckets[d] or rec.recorded_at > buckets[d][key]["recorded"]:
                    buckets[d][key] = {
                        **r,
                        "recorded": rec.recorded_at,
                        "recordId": rec.id,
                        "asOf": v["day"],
                        "version": rec.profile_version,
                    }
            if d >= 0 and r["delivery"] and r["delivery"][:10] > r["due"] and r["outcome"] == "late":
                first_warning[key] = max(d, first_warning.get(key, 0))
    metrics = []
    for d, bucket in buckets.items():
        all_rows = list(bucket.values())
        rows = [r for r in all_rows if r["outcome"] in ("late", "onTime")]
        signals = [r for r in rows if r["signals"]]
        hits = sum(r["outcome"] == "late" for r in signals)
        metrics.append(
            dict(
                days=d,
                system=score(rows, "delivery"),
                breakdown=dict(
                    system=distribution(all_rows, "delivery"), manual=distribution(all_rows, "manual")
                ),
                paired=matched(rows),
                reviewed=sum((r["recordId"], r["id"]) in notes for r in all_rows),
                missingLate=sum(r["outcome"] == "late" and not r["delivery"] for r in rows),
                manual=score(rows, "manual"),
                reminders=len(signals),
                reminderHits=hits,
                changed=sum(bool(r["changed"]) for r in rows),
                lateNow=sum(bool(r["changed"] and r["lateNow"]) for r in rows),
                helped=sum(
                    r["outcome"] == "onTime"
                    and any(
                        instant >= r["recorded"] and day <= r["actual"]
                        for instant, day in interventions[r["id"], r["due"]]
                    )
                    for r in rows
                ),
            )
        )
    return dict(
        metrics=metrics,
        items=items[:30],
        total=sum(r.kind != "review" for r in records),
        snapshots=snapshots,
        cases=case_list(buckets[period], period, category, offset, notes),
        leadDays=round(sum(first_warning.values()) / len(first_warning), 1) if first_warning else None,
    )


def changes(records, results):
    previous = next((r for r in records if r.kind == "shadow"), None)
    if not previous:
        return []
    old = {r["id"]: r for r in previous.evidence["rows"]}
    alerts = defaultdict(list)
    for r in results:
        before = old.get(r["id"])
        if not before or r["outstanding"] <= 0:
            continue
        if r["verdict"] == "within" and not r["overdue"]:
            continue
        fields = ["due", "focus", "verdict", "gaps"]
        moved = before["latest"] != r["latest"] and before["latest"] and r["latest"]
        if moved:
            diff = datetime.fromisoformat(r["latest"]) - datetime.fromisoformat(before["latest"])
            moved = abs(diff.total_seconds()) >= 1800
        if moved or any(before[k] != r[k] for k in fields):
            key = r["gaps"][0] if r["gaps"] else r["focus"] or "交期变化"
            alerts[key].append(r["number"])
    return [{"cause": k, "orders": v, "since": previous.evidence["day"]} for k, v in alerts.items()]


def past(workshop, days_to_keep, at):
    return (DecisionRecord.workshop_id == workshop, DecisionRecord.recorded_at < at - days_to_keep * 86400)


async def capture(database, workshop, instant):
    """One scheduled, local-only shadow snapshot per factory day. Never synthesize missed days."""
    async with database.sessions() as db:
        version = await begin(db, workshop)
        row = await db.get(DecisionProfile, workshop)
        shop = await db.get(Workshop, workshop)
        if not row or not shop or not shop.active:
            return
        profile = Settings.model_validate(row.settings)
        if not profile.pilot or not profile.shadow:
            return
        zone = ZoneInfo(shop.timezone)
        local = datetime.fromtimestamp(instant, zone)
        day = local.date().isoformat()
        if local.strftime("%H:%M") != profile.captureAt:
            return
        token = "shadow-" + day
        existing = select(DecisionRecord.id).where(
            DecisionRecord.workshop_id == workshop, DecisionRecord.token == token
        )
        if await db.scalar(existing):
            return
        # Privileged statistics job only. No accounts, private documents, model or external transports.
        rights = frozenset(
            {
                "orders.read",
                "orders.detail",
                "tasks.read",
                "stations.read",
                "resources.read",
                "products.read",
                "snapshots.read",
                "packages.read",
                "versions.read",
            }
        )
        actor = Actor(
            "shadow",
            "试算",
            shop.id,
            shop.name,
            shop.timezone,
            day,
            rights,
            None,
            frozenset(),
            factory_wide=True,
        )
        book = Book(db, actor, version)
        book.compact = True
        await book.load()
        floor = Floor.read(book)
        cfg = floor.current(profile)
        profile_version = row.version
    results = await asyncio.to_thread(schedule, floor, cfg, instant)
    async with database.transaction() as db:
        if db.get_bind().dialect.name == "sqlite":
            await db.execute(text("BEGIN IMMEDIATE"))
        current = await db.scalar(
            select(Workspace.revision).where(Workspace.workshop_id == workshop).with_for_update()
        )
        latest = await db.get(DecisionProfile, workshop)
        if current != version or not latest or latest.version != profile_version or await db.scalar(existing):
            return
        db.add(
            DecisionRecord(
                workshop_id=workshop,
                revision=version,
                profile_version=profile_version,
                kind="shadow",
                token=token,
                recorded_at=instant,
                evidence=record_data(floor, cfg, results),
            )
        )
        return True


async def maintenance(database, instant, *, expire=False):
    async with database.sessions() as db:
        jobs = [(p.workshop_id, p.settings) for p in (await db.scalars(select(DecisionProfile))).all()]
    for workshop, raw in jobs:
        try:
            plan = Settings.model_validate(raw)
            if expire:
                async with database.transaction() as db:
                    current = await db.get(DecisionProfile, workshop, with_for_update=True)
                    if current:
                        days_to_keep = Settings.model_validate(current.settings).keepDays
                        await db.execute(delete(DecisionRecord).where(*past(workshop, days_to_keep, instant)))
            if plan.pilot and plan.shadow:
                await capture(database, workshop, instant)
        except (SQLAlchemyError, ValueError, LookupError, OSError, Problem, OverflowError) as exc:
            logging.getLogger(__name__).warning("Skipped a decision snapshot (%s)", type(exc).__name__)


async def background(database):
    last = None
    while True:
        await asyncio.sleep(25)
        instant = now()
        try:
            await maintenance(database, instant, expire=last != instant // 86400)
            last = instant // 86400
        except (SQLAlchemyError, ValueError, LookupError, OSError) as exc:
            logging.getLogger(__name__).warning(
                "Local decision snapshot unavailable (%s)", type(exc).__name__
            )
