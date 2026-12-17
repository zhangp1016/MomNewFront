"""Server-owned account provisioning and password sign-in for configured workshops."""

import asyncio
import hashlib
import hmac
import secrets
from functools import lru_cache

from fastapi import APIRouter, Request, Response
from pydantic import SecretStr
from sqlalchemy import delete, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import API
from ..errors import Problem
from ..identity.api import Principal, clear_cookie, session_cookie
from ..identity.service import current, end_session, log_event, new_session
from ..identity.tables import LoginSession, LoginTicket, Membership, Person, Workshop, key, now
from .fields import Code, Id, Input, Login, Name, Password, ensure
from .roles import grants_for
from .tables import Account, Workspace

router = APIRouter(prefix=API, tags=["accounts"])


# Keep the memory-hard verification work off the event loop. Bound concurrent memory use.
@lru_cache(maxsize=1)
def worker_slots():
    return asyncio.Semaphore(3)


def derive(raw: str, salt: str) -> str:
    return hashlib.scrypt(
        raw.encode(), salt=bytes.fromhex(salt), n=2**17, r=8, p=1, maxmem=192 * 1024 * 1024, dklen=32
    ).hex()


async def encode(secret: SecretStr, salt: str | None = None) -> str:
    salt = salt or secrets.token_hex(16)
    async with worker_slots():
        hashed = await asyncio.to_thread(derive, secret.get_secret_value(), salt)
    return f"scrypt-v1${salt}${hashed}"


class Credentials(Input):
    workshop: Id
    login: Login
    password: SecretStr


class Setup(Input):
    workshop: Id
    name: Name
    login: Login
    password: Password
    manager: Name
    code: Code = "ADMIN"


async def revoke(db: AsyncSession, member: Membership) -> None:
    for table in (LoginSession, LoginTicket):
        await db.execute(delete(table).where(table.membership_id == member.id))


async def create_staff(
    db: AsyncSession,
    workshop: str,
    name: str,
    code: str,
    login: str,
    hashed: str,
    roles: list[str],
    stations: list[str] | None,
) -> tuple[Person, Membership, Account]:
    person = Person(id=key(), name=name)
    db.add(person)
    await db.flush()
    member = Membership(
        person_id=person.id, workshop_id=workshop, grants=grants_for(roles), station_ids=stations, file_ids=[]
    )
    db.add(member)
    await db.flush()
    account = Account(
        workshop_id=workshop,
        membership_id=member.id,
        code=code,
        login=login,
        password_hash=hashed,
        roles=roles,
    )
    db.add(account)
    await db.flush()
    return person, member, account


async def initialize(db: AsyncSession, data: Setup, request_id: str, *, adopt: bool = False) -> str:
    existing = await db.get(Workshop, data.workshop)
    if existing:
        # Only the local administrative CLI may attach the workspace to a v0001 identity.
        ensure(adopt and existing.active and existing.name == data.name, "workshop_exists")
        ensure(not await db.get(Workspace, data.workshop), "workshop_exists")
    hashed = await encode(data.password)
    if not existing:
        db.add(Workshop(id=data.workshop, name=data.name, timezone="Asia/Shanghai"))
        await db.flush()
    db.add(Workspace(workshop_id=data.workshop))
    _, member, _ = await create_staff(
        db, data.workshop, data.manager, data.code, data.login, hashed, ["admin"], None
    )
    log_event(db, request_id, "workshop.initialized", member)
    return member.id


async def empty_site(db: AsyncSession) -> bool:
    return await db.scalar(select(Workshop.id).limit(1)) is None


@router.get("/access")
async def access(request: Request) -> dict:
    state = request.app.state
    async with state.database.sessions() as db:
        return {"setup": state.settings.environment == "local" and await empty_site(db)}


async def signin(db: AsyncSession, data: Credentials) -> str | None:
    account = await db.scalar(
        select(Account)
        .where(Account.workshop_id == data.workshop, Account.login == data.login)
        .with_for_update()
    )
    if account and account.retry_at > now():
        raise Problem(429, "try_later")
    stored = account.password_hash if account else "scrypt-v1$" + secrets.token_hex(16) + "$" + "0" * 64
    encoded = await encode(data.password, stored.split("$")[1])
    if account and hmac.compare_digest(encoded, stored):
        account.failures = account.retry_at = 0
        return account.membership_id
    if account:
        account.failures += 1
        if account.failures >= 5:
            account.retry_at = now() + 60
            account.failures = 0
    return None


async def enter(request: Request, data: Credentials | Setup) -> Response:
    state = request.app.state
    settings = state.settings
    ensure(not request.query_params, "invalid_query", 422)
    ttl = settings.session_minutes * 60
    request_id = request.state.request_id
    try:
        async with state.database.transaction() as db:
            # SQLite ignores SELECT FOR UPDATE. Serialize the account lookup with
            # password resets, failure counters and session creation.
            if db.get_bind().dialect.name == "sqlite":
                await db.execute(text("BEGIN IMMEDIATE"))
            if isinstance(data, Setup):
                ensure(settings.environment == "local" and await empty_site(db), "setup_closed", 403)
                # Browser bootstrap is loopback-only, with a single fixed workshop key.
                ensure(data.workshop == "main", "invalid_workshop", 422)
                member_id = await initialize(db, data, request_id)
            else:
                member_id = await signin(db, data)
            token = await new_session(db, member_id, ttl, request_id)
            previous = request.cookies.get(settings.cookie)
            if token and previous:
                await end_session(db, previous, request_id)
    except IntegrityError:
        raise Problem(409, "setup_closed") from None
    if not token:
        raise Problem(401, "credentials_rejected")
    return session_cookie(settings, token, ttl)


@router.post("/account/login", status_code=204)
async def login(request: Request, data: Credentials) -> Response:
    return await enter(request, data)


@router.post("/account/setup", status_code=204)
async def setup(request: Request, data: Setup) -> Response:
    return await enter(request, data)


class PasswordChange(Input):
    previous: SecretStr
    password: Password


@router.post("/account/password", status_code=204)
async def change_password(request: Request, actor: Principal, data: PasswordChange) -> Response:
    """Change only this session's password, then require sign-in on every terminal."""
    state = request.app.state
    ensure(not request.query_params, "invalid_query", 422)
    ensure(request.headers.get("X-MiniMOM-Scope"), "scope_required", 428)
    ensure(data.previous != data.password, "password_unchanged", 422)
    async with state.database.transaction() as db:
        if db.get_bind().dialect.name == "sqlite":
            await db.execute(text("BEGIN IMMEDIATE"))
        account = await db.scalar(
            select(Account)
            .join(Membership)
            .where(
                Membership.person_id == actor.person_id,
                Membership.workshop_id == actor.workshop_id,
            )
            .with_for_update(of=Account)
        )
        ensure(account, "access_denied", 403)
        fresh = await current(db, request.cookies.get(state.settings.cookie, ""))
        ensure(fresh == actor, "scope_changed", 403)
        member_id = await signin(
            db, Credentials(workshop=actor.workshop_id, login=account.login, password=data.previous)
        )
        if member_id:
            member = await db.get(Membership, member_id)
            account.password_hash = await encode(data.password)
            await revoke(db, member)
            log_event(db, request.state.request_id, "password.changed", member)
    # Commit failed-attempt counters even when the old password was wrong.
    ensure(member_id, "incorrect_password", 403)
    return clear_cookie(state.settings)
