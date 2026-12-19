"""Account-owned assistant preferences and inert answer snapshots, separate from business writes."""

import asyncio
import hashlib
import json
import re
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Request
from pydantic import Field, StringConstraints
from sqlalchemy import delete, exists, func, select, text
from sqlalchemy.exc import SQLAlchemyError

from .config import API
from .factory.fields import Day, Id, Input, ensure
from .factory.tables import AssistantPreferences, AssistantService, AssistantThread, AssistantTurn, Workspace
from .identity.api import Principal
from .identity.service import current
from .identity.tables import key, now

router = APIRouter(prefix=API + "/workshops/{workshop_id}/assistant", tags=["assistant"])
DAYS = 30
LIFETIME = DAYS * 86400
TEST_WINDOW = 300
PAGE = 24
MAX_TURNS = 50
CREDENTIAL = re.compile(
    r"(?:sk-[\w-]{8,}|(?:bearer\s+|(?:api[\s_-]?key|token|password|密码|密钥)\s*[:=：]\s*)\S{4,}"
    r"|-----BEGIN \w+ PRIVATE KEY)",
    re.I,
)


def access(actor):
    # Stable across sign-ins and shifts. New files in a factory-wide engineering library
    # do not change the reader's authority. Keep separate area grant/station combinations.
    def scope(p):
        return [
            p.area_id,
            sorted(p.areas),
            sorted(p.roles),
            sorted(p.grants),
            sorted(p.stations) if p.stations is not None else None,
            p.factory_wide,
            p.area_full,
            sorted(p.files) if p.stations is not None or "engineering.read" not in p.grants else None,
        ]

    return hashlib.sha256(json.dumps([scope(actor), *map(scope, actor.parts)]).encode()).hexdigest()


def is_admin(actor):
    return (
        actor.factory_wide
        and actor.stations is None
        and not actor.area_id
        and actor.roles == ("admin",)
        and "people.manage" in actor.grants
    )


def guard(request, actor, factory, *, admin=False):
    ensure(
        actor.workshop_id == factory and actor.grants and not getattr(request.app.state, "training", False),
        "access_denied",
        403,
    )
    ensure(not request.query_params, "invalid_query", 422)
    ensure(request.headers.get("X-MiniMOM-Scope"), "scope_required", 428)
    if admin:
        ensure(is_admin(actor), "access_denied", 403)


async def recheck(request, db, actor):
    token = request.cookies.get(request.app.state.settings.cookie, "")
    ensure(await current(db, token) == actor, "scope_changed", 403)


@asynccontextmanager
async def locked(request, actor):
    """Serialize only short updates. Chat history never bumps the production revision."""
    async with request.app.state.database.transaction() as db:
        if db.get_bind().dialect.name == "sqlite":
            await db.execute(text("BEGIN IMMEDIATE"))
        area = await db.scalar(
            select(Workspace).where(Workspace.workshop_id == actor.workshop_id).with_for_update()
        )
        ensure(area, "module_not_connected", 503)
        await recheck(request, db, actor)
        yield db


async def purge(database):
    instant = now()
    async with database.transaction() as db:
        await db.execute(
            delete(AssistantService).where(
                AssistantService.slot == "tested", AssistantService.changed_at <= instant - TEST_WINDOW
            )
        )
        await db.execute(delete(AssistantTurn).where(AssistantTurn.recorded_at <= instant - LIFETIME))
        await db.execute(
            delete(AssistantThread).where(~exists().where(AssistantTurn.thread_id == AssistantThread.id))
        )


async def cleanup_loop(database):
    while True:
        try:
            if await database.ready():
                await purge(database)
        except (SQLAlchemyError, OSError):
            # An uncommissioned or temporarily unavailable database must not block startup.
            # Reads independently enforce expiry, even between cleanup runs.
            pass
        await asyncio.sleep(300)


Pin = Literal[
    "brief",
    "today",
    "risk",
    "compare",
    "review",
    "orders",
    "delivery",
    "inspection",
    "draft",
    "impact",
    "readiness",
    "models",
    "tasks",
    "transfers",
    "stations",
]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=96)]
Positive = Annotated[int, Field(ge=1, le=2147483647)]


class Preferences(Input):
    temporary: bool
    pins: Annotated[list[Pin], Field(max_length=4)]


class Anchor(Input):
    reportKind: (
        Literal["today", "tomorrow", "through", "overdue", "unplanned", "risk", "order", "brief"] | None
    ) = None
    orderId: Id | None = None
    productId: Id | None = None
    stationId: Id | None = None
    areaId: Id | None = None
    objectCode: Annotated[str, Field(max_length=120)] = ""
    drawing: Annotated[str, Field(max_length=120)] = ""


class Fact(Input):
    label: Annotated[str, Field(max_length=200)]
    value: Annotated[str, Field(max_length=500)]
    caption: Annotated[str, Field(max_length=600)] = ""
    tone: Literal[
        "normal", "notice", "warning", "good", "bad", "danger", "ok", "muted", "warn", "info", ""
    ] = ""


class Snapshot(Input):
    title: Annotated[str, Field(min_length=1, max_length=300)]
    subtitle: Annotated[str, Field(max_length=300)] = ""
    tone: Literal[
        "normal", "notice", "warning", "good", "bad", "danger", "ok", "muted", "warn", "info", ""
    ] = ""
    metrics: Annotated[list[Fact], Field(max_length=8)] = []
    rows: Annotated[list[Fact], Field(max_length=16)] = []
    sources: Annotated[list[Annotated[str, Field(max_length=320)]], Field(max_length=6)] = []
    note: Annotated[str, Field(max_length=900)] = ""


class Turn(Input):
    threadId: Id | None = None
    revision: Positive | None = None
    title: Title
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=360)]
    anchor: Anchor
    snapshot: Snapshot


class Lookup(Input):
    day: Day | None = None
    term: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] = ""
    offset: Annotated[int, Field(ge=0, le=1000000)] = 0


class Change(Input):
    revision: Positive


class Rename(Change):
    title: Title


def preferences(actor, row):
    return {
        "days": DAYS,
        "temporary": bool(row and row.temporary),
        "pins": row.pins if row else [],
        "manager": is_admin(actor),
        "maxTurns": MAX_TURNS,
    }


@router.get("/preferences")
async def get_preferences(request: Request, actor: Principal, workshop_id: str):
    guard(request, actor, workshop_id)
    async with request.app.state.database.sessions() as db:
        return preferences(actor, await db.get(AssistantPreferences, (workshop_id, actor.person_id)))


@router.post("/preferences")
async def set_preferences(request: Request, actor: Principal, workshop_id: str, data: Preferences):
    guard(request, actor, workshop_id)
    ensure(len(set(data.pins)) == len(data.pins), "invalid_pins", 422)
    async with locked(request, actor) as db:
        row = await db.merge(
            AssistantPreferences(workshop_id=workshop_id, actor_id=actor.person_id, **data.model_dump())
        )
        return preferences(actor, row)


def visible(actor):
    return select(AssistantThread).where(
        AssistantThread.workshop_id == actor.workshop_id,
        AssistantThread.actor_id == actor.person_id,
        AssistantThread.access == access(actor),
        AssistantThread.updated_at > now() - LIFETIME,
    )


async def owned(db, actor, thread_id, revision=None):
    row = await db.scalar(visible(actor).where(AssistantThread.id == thread_id))
    ensure(row, "conversation_missing", 404)
    if revision is not None:
        ensure(revision == row.revision, "conversation_changed")
    return row


def summary(row):
    return {
        "id": row.id,
        "revision": row.revision,
        "title": row.title,
        "updatedAt": row.updated_at,
        "anchor": row.anchor,
    }


def reject_credentials(data):
    ensure(not CREDENTIAL.search(data.model_dump_json()), "assistant_sensitive", 422)


@router.post("/history/turn")
async def append(request: Request, actor: Principal, workshop_id: str, data: Turn):
    guard(request, actor, workshop_id)
    reject_credentials(data)
    ensure(bool(data.threadId) == bool(data.revision), "conversation_changed")
    instant = now()
    anchor = data.anchor.model_dump(exclude_none=True)
    async with locked(request, actor) as db:
        if data.threadId:
            row = await owned(db, actor, data.threadId, data.revision)
            seq, count = (
                await db.execute(
                    select(func.max(AssistantTurn.sequence), func.count()).where(
                        AssistantTurn.thread_id == row.id, AssistantTurn.recorded_at > instant - LIFETIME
                    )
                )
            ).one()
            ensure(count and count < MAX_TURNS, "conversation_full")
            sequence = seq + 1
            row.revision += 1
            row.updated_at = instant
            row.anchor = anchor
        else:
            row = AssistantThread(
                id=key(),
                workshop_id=workshop_id,
                actor_id=actor.person_id,
                access=access(actor),
                anchor=anchor,
                title=data.title,
                updated_at=instant,
            )
            db.add(row)
            await db.flush()
            sequence = 1
        db.add(
            AssistantTurn(
                thread_id=row.id,
                sequence=sequence,
                recorded_at=instant,
                question=data.question,
                snapshot={"answer": data.snapshot.model_dump(exclude_defaults=True), "anchor": anchor},
            )
        )
        return {**summary(row), "recordedAt": instant}


@router.post("/history/search")
async def search(request: Request, actor: Principal, workshop_id: str, data: Lookup):
    guard(request, actor, workshop_id)
    query = visible(actor)
    if data.day:
        start = datetime.fromisoformat(data.day).replace(tzinfo=ZoneInfo(actor.timezone))
        ensure(1970 <= start.year < 9999, "invalid_query", 422)
        query = query.where(
            AssistantThread.updated_at >= int(start.timestamp()),
            AssistantThread.updated_at < int((start + timedelta(days=1)).timestamp()),
        )
    if data.term:
        term = data.term.lower()
        matches = exists().where(
            AssistantTurn.thread_id == AssistantThread.id,
            AssistantTurn.recorded_at > now() - LIFETIME,
            func.lower(AssistantTurn.question).contains(term, autoescape=True)
            | func.lower(AssistantTurn.snapshot["anchor"]["objectCode"].as_string()).contains(
                term, autoescape=True
            )
            | func.lower(AssistantTurn.snapshot["answer"]["title"].as_string()).contains(
                term, autoescape=True
            ),
        )
        query = query.where(func.lower(AssistantThread.title).contains(term, autoescape=True) | matches)
    async with request.app.state.database.sessions() as db:
        rows = (
            await db.scalars(
                query.order_by(AssistantThread.updated_at.desc(), AssistantThread.id.desc())
                .offset(data.offset)
                .limit(PAGE + 1)
            )
        ).all()
        return {"items": [summary(row) for row in rows[:PAGE]], "more": len(rows) > PAGE}


@router.get("/history/{thread_id}")
async def history(request: Request, actor: Principal, workshop_id: str, thread_id: Id):
    guard(request, actor, workshop_id)
    async with request.app.state.database.sessions() as db:
        row = await owned(db, actor, thread_id)
        turns = await db.scalars(
            select(AssistantTurn)
            .where(AssistantTurn.thread_id == row.id, AssistantTurn.recorded_at > now() - LIFETIME)
            .order_by(AssistantTurn.sequence)
        )
        return {
            **summary(row),
            "turns": [{"question": t.question, "recordedAt": t.recorded_at, **t.snapshot} for t in turns],
        }


@router.post("/history/{thread_id}/rename")
async def rename(request: Request, actor: Principal, workshop_id: str, thread_id: Id, data: Rename):
    guard(request, actor, workshop_id)
    reject_credentials(data)
    async with locked(request, actor) as db:
        row = await owned(db, actor, thread_id, data.revision)
        row.title = data.title
        row.revision += 1
        return summary(row)


@router.post("/history/{thread_id}/delete")
async def remove(request: Request, actor: Principal, workshop_id: str, thread_id: Id, data: Change):
    guard(request, actor, workshop_id)
    async with locked(request, actor) as db:
        row = await owned(db, actor, thread_id, data.revision)
        await db.delete(row)
        return {"deleted": True}
