"""One opt-in chat planner per factory. A test ticket pins every setting, credential and actor."""

import asyncio
import os
import stat
from pathlib import Path
from time import monotonic
from typing import Annotated, Literal

import httpx
from cryptography.fernet import Fernet, InvalidToken
from fastapi import APIRouter, Request
from pydantic import Field, SecretStr
from sqlalchemy import select
from sqlalchemy.engine import make_url

from .config import API, Settings
from .conversations import TEST_WINDOW, guard, locked
from .errors import Problem
from .factory.fields import Id, Input, ensure
from .factory.tables import AssistantCredential, AssistantRun, AssistantService, Workspace
from .identity.api import Principal
from .identity.tables import Audit, key, now

router = APIRouter(prefix=API + "/workshops/{workshop_id}/assistant/service", tags=["assistant"])


class Candidate(Input):
    revision: Id
    mode: Literal["deepseek", "intranet"]
    url: Annotated[str, Field(max_length=300)] = ""
    model: Annotated[str, Field(min_length=1, max_length=120, pattern=r"^[a-zA-Z0-9._:/-]+$")]
    keyAction: Literal["keep", "replace", "clear"]
    apiKey: SecretStr | None = None
    external: bool = False
    analysis: bool = False
    perMinute: Annotated[int, Field(ge=1, le=60)]
    daily: Annotated[int, Field(ge=1, le=10000)]


class Apply(Input):
    revision: Id
    testId: Id | None = None
    mode: Literal["off"] | None = None


def vault(cfg: Settings, create: bool):
    """A deployment secret or a local, owner-only key outside SQLite and its backup copies."""
    master = cfg.ai_master_key.get_secret_value()
    if master:
        return Fernet(master.encode("ascii"))
    url = make_url(cfg.database_url.get_secret_value())
    if (
        cfg.environment != "local"
        or url.get_backend_name() != "sqlite"
        or not url.database
        or url.database == ":memory:"
    ):
        raise ValueError("Configure a master key")
    path = Path(url.database).with_suffix(".assistant.key")
    if create:
        try:
            fd = os.open(path, os.O_CREAT | os.O_WRONLY | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        except FileExistsError:
            pass
        else:
            with os.fdopen(fd, "wb") as stream:
                stream.write(Fernet.generate_key())
                stream.flush()
                os.fsync(stream.fileno())
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise ValueError("Unsafe key file")
        return Fernet(stream.read(128))


async def credential(cfg, row, *, encrypted=None, raw=None):
    binding = f"{row.workshop_id}\n{row.id}\n".encode()
    try:
        box = await asyncio.to_thread(vault, cfg, raw is not None)
        if raw is not None:
            return box.encrypt(binding + raw.encode("ascii"))
        plain = box.decrypt(encrypted)
        if not plain.startswith(binding):
            raise ValueError("Mismatched service")
        return SecretStr(plain[len(binding) :].decode("ascii"))
    except (ValueError, InvalidToken, OSError, AttributeError) as exc:
        raise Problem(409, "assistant_vault") from exc


def destinations(cfg):
    return sorted(set(cfg.ai_intranet_urls) | ({cfg.ai_url} if cfg.ai_mode == "intranet" else set()))


def configured(cfg, opts, secret):
    mode = opts["mode"]
    ensure(not opts.get("analysis") or mode == "intranet", "model_consent", 422)
    if mode == "deepseek":
        ensure(cfg.ai_allow_external and opts["external"], "external_disabled", 403)
        ensure(not opts["url"] and secret.get_secret_value(), "model_key_required", 422)
    elif mode == "intranet":
        ensure(not opts["external"] and opts["url"] in destinations(cfg), "model_destination", 422)
    else:
        raise Problem(422, "model_destination")
    settings = cfg.model_copy(
        update={
            "ai_mode": mode,
            "ai_url": opts["url"],
            "ai_model": opts["model"],
            "ai_key": secret,
            "ai_per_minute": opts["perMinute"],
            "ai_daily": opts["daily"],
        }
    )
    try:
        settings.validate_ai()
    except ValueError as exc:
        raise Problem(422, "model_destination") from exc
    return settings


async def slot(db, factory, name="active"):
    return await db.scalar(
        select(AssistantService).where(AssistantService.workshop_id == factory, AssistantService.slot == name)
    )


async def environment(db, cfg, factory):
    if cfg.ai_mode == "off":
        return False
    if cfg.ai_factory_id:
        return cfg.ai_factory_id == factory
    # Preserve existing single-factory deployments. A shared database needs an explicit owner.
    return (
        await db.scalar(select(Workspace.workshop_id).where(Workspace.workshop_id != factory).limit(1))
    ) is None


def revision(row):
    return row.id if row else "environment"


def off(cfg):
    return {
        "mode": "off",
        "url": "",
        "model": "",
        "hasKey": False,
        "external": False,
        "analysis": False,
        "perMinute": cfg.ai_per_minute,
        "daily": cfg.ai_daily,
    }


async def options(db, cfg, factory, row):
    if row:
        return {field: row.options.get(field, default) for field, default in off(cfg).items()}
    if await environment(db, cfg, factory):
        return {
            **off(cfg),
            "mode": cfg.ai_mode,
            "model": cfg.ai_model,
            "url": cfg.ai_url,
            "external": cfg.ai_mode == "deepseek",
            "hasKey": bool(cfg.ai_key.get_secret_value()),
        }
    return off(cfg)


async def secret_for(db, cfg, row):
    if not row:
        return cfg.ai_key
    item = await db.get(AssistantCredential, row.id)
    ensure(item, "assistant_vault")
    return await credential(cfg, row, encrypted=item.encrypted)


async def resolve(request, actor, db, *, with_secret=False):
    cfg = request.app.state.settings
    factory = actor.workshop_id
    row = await slot(db, factory)
    fallback = cfg.model_copy(
        update={"ai_mode": "off", "ai_key": SecretStr(""), "ai_model": "", "ai_url": ""}
    )
    if getattr(request.app.state, "training", False):
        return fallback, revision(row)
    if not row:
        return (cfg if await environment(db, cfg, factory) else fallback), revision(row)
    if row.options["mode"] != "off":
        try:
            secret = SecretStr("")
            if row.options["hasKey"]:
                secret = await secret_for(db, cfg, row) if with_secret else SecretStr("configured")
            return configured(cfg, row.options, secret), revision(row)
        except Problem:
            # Revoked deployment policy or a missing vault can never fall through to another provider.
            pass
    return fallback, revision(row)


async def capability(request, actor, db=None):
    from .model_planner import capability as expose

    if db is None:
        async with request.app.state.database.sessions() as session:
            return await capability(request, actor, session)
    cfg, version = await resolve(request, actor, db, with_secret=True)
    data = expose(cfg, actor)
    if data.get("optIn") and version != "environment":
        data["revision"] = version
        active = await slot(db, actor.workshop_id)
        if cfg.ai_mode == "intranet" and active and active.id == version and active.options.get("analysis"):
            data["analysis"] = True
    return data


def audit(db, request, actor, event):
    db.add(
        Audit(
            request_id=request.state.request_id,
            person_id=actor.person_id,
            workshop_id=actor.workshop_id,
            event="assistant.service." + event,
        )
    )


@router.get("")
async def get_service(request: Request, actor: Principal, workshop_id: str):
    guard(request, actor, workshop_id, admin=True)
    cfg = request.app.state.settings
    async with request.app.state.database.sessions() as db:
        row = await slot(db, workshop_id)
        settings, _ = await resolve(request, actor, db, with_secret=True)
        return {
            **await options(db, cfg, workshop_id, row),
            "revision": revision(row),
            "changedAt": row.changed_at if row else None,
            "canExternal": cfg.ai_allow_external,
            "urls": destinations(cfg),
            "effective": settings.ai_mode,
        }


@router.post("/test")
async def test_service(request: Request, actor: Principal, workshop_id: str, data: Candidate):
    from .model_planner import ChatPlanner, ProviderStatus, reserve

    guard(request, actor, workshop_id, admin=True)
    state = request.app.state
    cfg = state.settings
    async with state.database.sessions() as db:
        old = await slot(db, workshop_id)
        ensure(data.revision == revision(old), "model_changed")
        before = await options(db, cfg, workshop_id, old)
        ensure((data.apiKey is not None) == (data.keyAction == "replace"), "invalid_model_key", 422)
        if data.keyAction == "keep":
            ensure(
                before["mode"] == data.mode and before["url"] == data.url and before["hasKey"],
                "model_rekey",
                422,
            )
            secret = await secret_for(db, cfg, old)
        else:
            secret = data.apiKey or SecretStr("")
        raw = secret.get_secret_value()
        ensure(
            data.keyAction == "clear" or (0 < len(raw) <= 2048 and all(32 < ord(c) < 127 for c in raw)),
            "invalid_model_key",
            422,
        )
        opts = {**data.model_dump(exclude={"keyAction", "apiKey", "revision"}), "hasKey": bool(raw)}
        settings = configured(cfg, opts, secret)
    candidate = AssistantService(
        id=key(),
        workshop_id=workshop_id,
        actor_id=actor.person_id,
        slot="tested",
        base=data.revision,
        tested_scope=request.state.scope_revision,
        options=opts,
    )
    cipher = await credential(cfg, candidate, raw=raw) if raw else None
    # Probes consume the current budget, never a larger proposed budget.
    limits = settings.model_copy(update={"ai_daily": before["daily"], "ai_per_minute": before["perMinute"]})
    rid = await reserve(request, actor, limits, data.revision)
    ensure(rid, "model_budget", 429)
    started = monotonic()
    failure = None
    try:
        async with asyncio.timeout(settings.ai_timeout):
            await ChatPlanner(settings, getattr(state, "model_transport", None)).propose(
                "哪些机床需要核对状态", allowed=("listStations",), order_id=None
            )
    except ProviderStatus as exc:
        failure = {
            401: "model_authorization",
            403: "model_authorization",
            404: "model_not_found",
            429: "model_throttled",
        }.get(exc.status, "model_unreachable" if exc.status >= 500 else "model_incompatible")
    except (httpx.HTTPError, TimeoutError):
        failure = "model_unreachable"
    except (ValueError, KeyError, IndexError, AttributeError, TypeError, RecursionError):
        failure = "model_incompatible"
    async with locked(request, actor) as db:
        run = await db.get(AssistantRun, rid)
        run.status = "test_failed" if failure else "tested"
        run.elapsed_ms = round((monotonic() - started) * 1000)
        audit(db, request, actor, run.status)
        ensure(data.revision == revision(await slot(db, workshop_id)), "model_changed")
        prior = await slot(db, workshop_id, "tested")
        if prior:
            await db.delete(prior)
            await db.flush()
        if not failure:
            candidate.changed_at = now()
            db.add(candidate)
            await db.flush()
            if cipher:
                db.add(AssistantCredential(service_id=candidate.id, encrypted=cipher))
    if failure:
        raise Problem(422, failure)
    return {
        "testId": candidate.id,
        "expiresAt": candidate.changed_at + TEST_WINDOW,
        "elapsedMs": run.elapsed_ms,
    }


@router.post("/apply")
async def activate(request: Request, actor: Principal, workshop_id: str, data: Apply):
    guard(request, actor, workshop_id, admin=True)
    ensure(bool(data.mode) != bool(data.testId), "model_test_required", 422)
    cfg = request.app.state.settings
    async with locked(request, actor) as db:
        old = await slot(db, workshop_id)
        ensure(data.revision == revision(old), "model_changed")
        candidate = await slot(db, workshop_id, "tested")
        if data.mode == "off":
            if candidate:
                await db.delete(candidate)
            row = AssistantService(
                id=key(), workshop_id=workshop_id, actor_id=actor.person_id, options=off(cfg)
            )
        else:
            ensure(
                candidate
                and data.testId == candidate.id
                and candidate.actor_id == actor.person_id
                and candidate.base == data.revision
                and candidate.tested_scope == request.state.scope_revision
                and candidate.changed_at > now() - TEST_WINDOW,
                "model_test_required",
            )
            secret = await secret_for(db, cfg, candidate) if candidate.options["hasKey"] else SecretStr("")
            configured(cfg, candidate.options, secret)
            row = candidate
        if old:
            await db.delete(old)
            await db.flush()
        row.slot = "active"
        row.base = row.tested_scope = None
        row.changed_at = now()
        db.add(row)
        audit(db, request, actor, "disabled" if data.mode else "enabled." + row.options["mode"])
        return {"mode": row.options["mode"], "revision": row.id}
