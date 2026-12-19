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
    if row["aim"] != "dispatch":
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


def review(records, ops, actor):
    actual = outcomes(ops, actor.timezone)
    buckets = {1: {}, 3: {}}
    first_warning = {}
    items = []
    interventions = defaultdict(list)
    for rec in records:
        v = rec.evidence
        rows = [evaluate(r, actual, actor.business_date) for r in v["rows"]]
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
            rows=rows,
            decision=v.get("decision"),
        )
        if len(items) < 30:
            for r, saved in zip(rows, v["rows"], strict=True):
                if v.get("decision") and r["id"] == v["decision"]["focus"]:
                    r["queue"] = saved.get("queue", [])
            items.append(item)
        if rec.kind == "choice":
            if v["decision"]["answer"] in {"adopt", "adjust"}:
                keys = {v["decision"]["focus"]} | {r["id"] for r in v["decision"]["effects"]}
                for selected in rows:
                    if selected["id"] in keys:
                        interventions[selected["id"], selected["due"]].append((rec.recorded_at, v["day"]))
            continue
        for r in rows:
            if r["outcome"] in {"removed", "pending"} or r["aim"] != "dispatch":
                continue
            d = days(r["due"], v["day"])
            key = (r["id"], r["due"])
            if d in buckets:
                buckets[d][key] = {**r, "recorded": rec.recorded_at}
            if d >= 0 and r["delivery"] and r["delivery"][:10] > r["due"] and r["outcome"] == "late":
                first_warning[key] = max(d, first_warning.get(key, 0))
    metrics = []
    for d, bucket in buckets.items():
        rows = list(bucket.values())
        signals = [r for r in rows if r["signals"]]
        hits = sum(r["outcome"] == "late" for r in signals)
        metrics.append(
            dict(
                days=d,
                system=score(rows, "delivery"),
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
        total=len(records),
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
