"""Permission-scoped projections shared by the workbench and the assistant."""

import asyncio
from datetime import date, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Request
from pydantic import Field
from sqlalchemy import select

from ..config import API
from ..conversations import CREDENTIAL, is_admin, locked, recheck
from ..factory.fields import Id, Input, Name, ensure
from ..factory.read import Book, begin
from ..factory.tables import DecisionProfile, DecisionRecord, Workspace
from ..identity.api import Principal
from ..identity.tables import Audit, now
from .assumptions import Settings, Trial, Update
from .briefing import movement
from .comparison import choose, compare
from .evidence import report
from .history import (
    HISTORY_SIZE,
    REASONS,
    changes,
    classify,
    days,
    record_data,
    record_slice,
    review,
)
from .history import evaluate as assess
from .history import outcomes as observed
from .inputs import Floor
from .narrative import analyze

router = APIRouter(prefix=API + "/workshops/{workshop_id}/assistant/decisions", tags=["assistant"])
Revision = Annotated[int, Field(ge=0)]


class View(Input):
    revision: Revision
    kind: Literal["brief", "today", "tomorrow", "through", "overdue", "unplanned", "risk", "order"]
    orderId: Id | None = None
    consent: Literal["intranet"] | None = None
    modelRevision: Id | None = None
    since: Literal["previous", "yesterday"] | None = None


def authorize(request, actor, workshop_id, *, planning=False):
    ensure(actor.workshop_id == workshop_id, "access_denied", 403)
    ensure(not request.query_params, "invalid_query", 422)
    ensure(request.headers.get("X-MiniMOM-Scope"), "scope_required", 428)
    reader = actor.for_right("orders.detail").for_right("orders.read").for_right("tasks.read")
    if planning:
        ensure(
            actor.factory_wide and actor.stations is None and not actor.area_id and not actor.parts,
            "order_scope",
            403,
        )
    return reader


async def load(db, reader, revision):
    version = await begin(db, reader.workshop_id)
    ensure(version == revision, "revision_conflict")
    book = Book(db, reader, version)
    book.compact = True
    await book.load()
    return book


@router.post("/report")
async def production(request: Request, actor: Principal, workshop_id: str, data: View):
    reader = rights(request, actor, workshop_id) if data.since else authorize(request, actor, workshop_id)
    ensure(
        (data.kind == "order") == bool(data.orderId) and bool(data.consent) == bool(data.modelRevision),
        "invalid_query",
        422,
    )
    async with request.app.state.database.sessions() as db:
        book = await load(db, reader, data.revision)
        await recheck(request, db, actor)
        cfg = None
        if data.kind == "brief" or data.since:
            _, cfg, _ = await settings(db, workshop_id)
        ops = book.live_orders()
        result = report(ops, reader, data.kind, data.orderId, as_of=book.meta["asOf"], calendar=cfg)
        if data.since:
            ensure(data.kind in ("brief", "order") and not data.consent, "invalid_query", 422)
            ensure(cfg.pilot or is_admin(actor), "decision_disabled")
            day = (
                (date.fromisoformat(actor.business_date) - timedelta(days=1)).isoformat()
                if data.since == "yesterday"
                else None
            )
            refs = await records(db, workshop_id, cfg.keepDays, last=True, day=day)
            result["since"] = data.since
            result["comparison"] = movement(refs[0], ops["orders"], data.orderId) if refs else None
        result.update(revision=book.revision, asOf=book.meta["asOf"])
    if data.consent:
        result["analysis"] = await analyze(request, actor, data.modelRevision, result)
    return result


class BaseQuery(Input):
    revision: Revision


class Citation(Input):
    trial: Trial
    fingerprint: str = Field(pattern="^[0-9a-f]{64}$")


class Explanation(Citation):
    consent: Literal["intranet"]
    modelRevision: Id


class Selection(Citation):
    answer: Literal["adopt", "adjust", "decline"]
    reason: Name


def rights(request, actor, workshop_id):
    reader = authorize(request, actor, workshop_id, planning=True)
    ensure(actor.grants.intersection({"orders.plan", "audit.read", "versions.review"}), "access_denied", 403)
    return reader


def privileges(request, actor):
    can_write = not getattr(request.app.state, "training", False)
    return dict(
        manager=can_write and is_admin(actor),
        planner=can_write and "orders.plan" in actor.grants,
        technical=can_write and ("versions.review" in actor.grants),
        decide=can_write and bool(actor.grants.intersection({"orders.plan", "audit.read"})),
    )


def audit(db, request, actor, event):
    db.add(
        Audit(
            request_id=request.state.request_id,
            person_id=actor.person_id,
            workshop_id=actor.workshop_id,
            event="decision." + event,
        )
    )


async def settings(db, workshop_id):
    row = await db.get(DecisionProfile, workshop_id)
    if not row:
        return 0, Settings(), None
    return row.version, Settings.model_validate(row.settings), row


async def verified(request, actor, revision, version=None, db=None):
    if db is None:
        async with request.app.state.database.sessions() as fresh:
            return await verified(request, actor, revision, version, fresh)
    await recheck(request, db, actor)
    current = await db.scalar(select(Workspace.revision).where(Workspace.workshop_id == actor.workshop_id))
    ensure(current == revision, "revision_conflict")
    if version is not None:
        expected = await db.scalar(
            select(DecisionProfile.version).where(DecisionProfile.workshop_id == actor.workshop_id)
        )
        ensure((expected or 0) == version, "decision_changed")


async def read_plan(request, actor, reader, data):
    async with request.app.state.database.sessions() as db:
        book = await load(db, reader, data.revision)
        version, profile, row = await settings(db, actor.workshop_id)
        floor = Floor.read(book)
        await recheck(request, db, actor)
        info = {"changedAt": row.changed_at, "by": book.people.get(row.actor_id)} if row else {}
        return floor, version, floor.current(profile), info


@router.post("/options")
async def options(request: Request, actor: Principal, workshop_id: str, data: BaseQuery):
    reader = rights(request, actor, workshop_id)
    floor, version, cfg, info = await read_plan(request, actor, reader, data)
    allowed = privileges(request, actor)
    ensure(cfg.pilot or allowed["manager"], "decision_disabled")
    return dict(
        revision=data.revision,
        zone=floor.zone,
        day=floor.day,
        version=version,
        profile=cfg.model_dump(),
        at=now(),
        **info,
        **allowed,
        **floor.options(),
    )


@router.post("/settings")
async def configure(request: Request, actor: Principal, workshop_id: str, data: Update):
    reader = rights(request, actor, workshop_id)
    access = privileges(request, actor)
    ensure(access["planner"] or access["technical"], "access_denied", 403)
    floor, version, old, _ = await read_plan(request, actor, reader, data)
    ensure(version == data.version, "decision_changed")
    cfg = data.profile
    floor.validate(cfg)
    if not access["manager"]:
        ensure(
            old.pilot
            and all(getattr(cfg, k) == getattr(old, k) for k in ("pilot", "shadow", "captureAt", "keepDays")),
            "access_denied",
            403,
        )
    if not access["technical"]:
        ensure(old.alternates == cfg.alternates, "access_denied", 403)
    if not access["planner"]:
        ensure(old.model_copy(update={"alternates": cfg.alternates}) == cfg, "access_denied", 403)
    ensure(not any(CREDENTIAL.search(r.reference) for r in cfg.alternates), "invalid_query", 422)
    async with locked(request, actor) as db:
        await verified(request, actor, data.revision, version, db)
        row = await db.get(DecisionProfile, workshop_id)
        if not row:
            row = DecisionProfile(workshop_id=workshop_id)
            db.add(row)
        row.actor_id = actor.person_id
        row.changed_at = now()
        row.version = version + 1
        row.settings = cfg.model_dump()
        audit(db, request, actor, "profile")
    return {"version": version + 1}


async def records(db, workshop_id, keep, *, last=False, day=None):
    stmt = (
        select(DecisionRecord)
        .where(DecisionRecord.workshop_id == workshop_id, DecisionRecord.recorded_at >= now() - keep * 86400)
        .order_by(DecisionRecord.recorded_at.desc(), DecisionRecord.id)
    )
    if day:
        stmt = stmt.where(DecisionRecord.token == "shadow-" + day)
    if last:
        stmt = stmt.where(DecisionRecord.kind == "shadow").limit(1)
    return list(await db.scalars(stmt))


async def evaluate(request, actor, reader, trial):
    ensure(now() - 900 <= trial.at <= now(), "decision_expired")
    floor, version, saved, _ = await read_plan(request, actor, reader, trial)
    ensure(version == trial.version, "decision_changed")
    result = await asyncio.to_thread(compare, floor, saved, trial)
    return floor, saved, result


@router.post("/trial")
async def run(request: Request, actor: Principal, workshop_id: str, data: Trial):
    reader = rights(request, actor, workshop_id)
    _, saved, result = await evaluate(request, actor, reader, data)
    await verified(request, actor, data.revision, data.version)
    if not data.assumptions:
        async with request.app.state.database.sessions() as db:
            history = await records(db, workshop_id, saved.keepDays, last=True)
            result["changes"] = changes(history, result["baseline"])
    return result


@router.post("/explain")
async def explain(request: Request, actor: Principal, workshop_id: str, data: Explanation):
    reader = rights(request, actor, workshop_id)
    t = data.trial
    _, _, result = await evaluate(request, actor, reader, t)
    ensure(result["fingerprint"] == data.fingerprint, "decision_changed")
    await verified(request, actor, t.revision, t.version)
    result["analysis"] = await analyze(request, actor, data.modelRevision, result, comparison=True)
    await verified(request, actor, t.revision, t.version)
    return result


@router.post("/record")
async def record(request: Request, actor: Principal, workshop_id: str, data: Selection):
    reader = rights(request, actor, workshop_id)
    ensure(privileges(request, actor)["decide"], "access_denied", 403)
    ensure(not CREDENTIAL.search(data.reason), "invalid_query", 422)
    trial = data.trial
    ensure(trial.focus and not trial.example, "invalid_query", 422)
    floor, saved, result = await evaluate(request, actor, reader, trial)
    ensure(result["fingerprint"] == data.fingerprint, "decision_changed")
    ensure(data.answer != "adopt" or not result["blocked"], "decision_unconfirmed")
    cfg = choose(floor, saved, trial)
    decision = {
        k: result[k]
        for k in ("label", "focus", "effects", "partial", "alternate", "strategy", "blocked", "temporary")
    }
    focus = next(r for r in (result["alternative"] or result["baseline"]) if r["id"] == trial.focus)
    decision.update(
        answer=data.answer,
        reason=data.reason,
        by=actor.name,
        number=focus["number"],
        expected=focus["delivery"],
    )
    token = "choice-" + data.fingerprint
    async with locked(request, actor) as db:
        await verified(request, actor, trial.revision, trial.version, db)
        ensure(
            not await db.scalar(
                select(DecisionRecord.id).where(
                    DecisionRecord.workshop_id == workshop_id, DecisionRecord.token == token
                )
            ),
            "decision_recorded",
        )
        entry = DecisionRecord(
            workshop_id=workshop_id,
            actor_id=actor.person_id,
            revision=trial.revision,
            token=token,
            kind="choice",
            profile_version=trial.version,
            evidence=record_data(floor, cfg, result["baseline"], decision=decision, asOf=trial.at),
        )
        db.add(entry)
        audit(db, request, actor, "choice")
        await db.flush()
        return {"id": entry.id}


class ReviewQuery(BaseQuery):
    daysAhead: Literal[1, 3] = 1
    category: Literal[
        "all",
        "attention",
        "reviewed",
        "miss",
        "falseAlarm",
        "missing",
        "ok",
        "hit",
        "unverified",
        "pending",
        "removed",
    ] = "attention"
    offset: Annotated[int, Field(ge=0, le=1_000_000)] = 0


class RecordPage(BaseQuery):
    recordId: Id
    offset: Annotated[int, Field(ge=0, le=1_000_000, multiple_of=HISTORY_SIZE)]


@router.post("/review-record")
async def review_record(request: Request, actor: Principal, workshop_id: str, data: RecordPage):
    reader = rights(request, actor, workshop_id)
    async with request.app.state.database.sessions() as db:
        book = await load(db, reader, data.revision)
        version, cfg, _ = await settings(db, workshop_id)
        ensure(cfg.pilot or is_admin(actor), "decision_disabled")
        source = await db.get(DecisionRecord, data.recordId)
        ensure(
            source
            and source.workshop_id == workshop_id
            and source.kind == "shadow"
            and source.recorded_at >= now() - cfg.keepDays * 86400,
            "not_found",
            404,
        )
        page = record_slice(source.evidence["rows"], data.offset)
        actual = observed(book.live_orders(), actor.timezone)
        page["rows"] = [assess(row, actual, actor.business_date) for row in page["rows"]]
    await verified(request, actor, data.revision, version)
    return page


class Diagnosis(BaseQuery):
    recordId: Id
    orderId: Id
    reason: Id


@router.post("/review-note")
async def review_note(request: Request, actor: Principal, workshop_id: str, data: Diagnosis):
    reader = rights(request, actor, workshop_id)
    ensure(privileges(request, actor)["decide"], "access_denied", 403)
    ensure(data.reason in REASONS, "invalid_query", 422)
    async with locked(request, actor) as db:
        await verified(request, actor, data.revision, db=db)
        _, cfg, _ = await settings(db, workshop_id)
        ensure(cfg.pilot, "decision_disabled")
        source = await db.get(DecisionRecord, data.recordId)
        ensure(
            source
            and source.workshop_id == workshop_id
            and source.kind == "shadow"
            and source.recorded_at >= now() - cfg.keepDays * 86400,
            "not_found",
            404,
        )
        snapshot = source.evidence
        prior = next((row for row in snapshot["rows"] if row["id"] == data.orderId), None)
        ensure(prior and days(prior["due"], snapshot["day"]) in (1, 3), "invalid_query", 422)
        book = Book(db, reader, data.revision)
        book.compact = True
        await book.load()
        row = assess(prior, observed(book.live_orders(), actor.timezone), actor.business_date)
        result = classify(row)
        ensure(result in ("miss", "falseAlarm", "missing"), "decision_changed")
        token = f"review-{source.id}-{prior['id']}"
        exists = await db.scalar(
            select(DecisionRecord).where(
                DecisionRecord.workshop_id == workshop_id, DecisionRecord.token == token
            )
        )
        if exists:
            ensure(exists.evidence["reason"] == data.reason, "decision_recorded")
            return {"id": exists.id, "replay": True}
        record = DecisionRecord(
            workshop_id=workshop_id,
            actor_id=actor.person_id,
            revision=data.revision,
            token=token,
            kind="review",
            profile_version=source.profile_version,
            evidence=dict(
                recordId=source.id,
                orderId=prior["id"],
                reason=data.reason,
                by=actor.name,
                outcome=row["outcome"],
                result=result,
                actual=row.get("actual"),
            ),
        )
        db.add(record)
        audit(db, request, actor, "review")
        await db.flush()
        return {"id": record.id, "replay": False}


@router.post("/review")
async def outcomes(request: Request, actor: Principal, workshop_id: str, data: ReviewQuery):
    reader = rights(request, actor, workshop_id)
    async with request.app.state.database.sessions() as db:
        book = await load(db, reader, data.revision)
        version, cfg, _ = await settings(db, workshop_id)
        ensure(cfg.pilot or is_admin(actor), "decision_disabled")
        items = await records(db, workshop_id, cfg.keepDays)
        source = book.live_orders()
    result = await asyncio.to_thread(
        review, items, source, actor, period=data.daysAhead, category=data.category, offset=data.offset
    )
    await verified(request, actor, data.revision, version)
    return dict(
        day=actor.business_date,
        revision=data.revision,
        version=version,
        canReview=cfg.pilot and privileges(request, actor)["decide"],
        reasons=REASONS,
        shadow=cfg.shadow,
        captureAt=cfg.captureAt,
        keepDays=cfg.keepDays,
        **result,
    )
