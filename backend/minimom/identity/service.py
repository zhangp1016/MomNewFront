"""Credentials are opaque. A session references a membership, never a copy of its permissions."""

import hashlib
import re
import secrets
from dataclasses import dataclass
from datetime import datetime
from zoneinfo import ZoneInfo

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..errors import Problem
from .tables import Audit, LoginSession, LoginTicket, Membership, Person, Workshop, now


@dataclass(frozen=True, slots=True)
class Actor:
    person_id: str
    name: str
    workshop_id: str
    workshop_name: str
    timezone: str
    business_date: str
    grants: frozenset[str]
    stations: frozenset[str] | None
    files: frozenset[str]
    area_id: str | None = None
    areas: tuple[str, ...] = ()
    factory_wide: bool = False
    area_full: bool = False
    roles: tuple[str, ...] = ()

    def can_view_station(self, station_id: str) -> bool:
        return self.stations is None or station_id in self.stations

    def can_view_asset(self, area_id: str | None, station_id: str | None) -> bool:
        return (not station_id or self.can_view_station(station_id)) and (
            not area_id or area_id == self.area_id or (self.factory_wide and self.area_id is None)
        )

    def can_view_file(self, file_id: str) -> bool:
        return "documents.read" in self.grants and file_id in self.files

    def public(self) -> dict:
        return {
            "id": self.person_id,
            "name": self.name,
            "grants": sorted(self.grants),
            "workshop": {
                "id": self.workshop_id,
                "name": self.workshop_name,
                "timeZone": self.timezone,
                "businessDate": self.business_date,
            },
            "stationIds": None if self.stations is None else sorted(self.stations),
        }

    def require(self, grant: str, workshop: str) -> None:
        if self.workshop_id != workshop or grant not in self.grants:
            raise Problem(403, "access_denied")


def log_event(session: AsyncSession, request_id: str, event: str, member: Membership | None = None) -> None:
    session.add(
        Audit(
            request_id=request_id,
            event=event,
            person_id=member.person_id if member else None,
            workshop_id=member.workshop_id if member else None,
        )
    )


def digest(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


async def issue_ticket(session: AsyncSession, member: Membership, ttl: int, request_id: str) -> str:
    if not member.active:
        raise Problem(403, "membership_disabled")
    await session.execute(delete(LoginTicket).where(LoginTicket.membership_id == member.id))
    code = secrets.token_urlsafe(32)
    session.add(LoginTicket(digest=digest(code), membership_id=member.id, expires_at=now() + ttl))
    log_event(session, request_id, "ticket.issued", member)
    return code


async def redeem(session: AsyncSession, code: str) -> str | None:
    # One atomic consume, even when two clients submit the same code concurrently.
    return await session.scalar(
        delete(LoginTicket)
        .where(LoginTicket.digest == digest(code), LoginTicket.expires_at > now())
        .returning(LoginTicket.membership_id)
    )


async def new_session(
    session: AsyncSession, member_id: str | None, ttl: int, request_id: str, terminal: str | None = None
) -> str | None:
    member = None
    if member_id:
        member = await session.scalar(
            select(Membership)
            .join(Person)
            .join(Workshop)
            .where(Membership.id == member_id, Membership.active, Person.active, Workshop.active)
        )
    if not member:
        log_event(session, request_id, "session.rejected")
        return None
    from ..factory.access import resolve

    scope = await resolve(session, member, None, signing_in=True, terminal=terminal)
    token = secrets.token_urlsafe(32)
    session.add(
        LoginSession(
            digest=digest(token), membership_id=member.id, expires_at=now() + ttl, area_id=scope.area_id
        )
    )
    log_event(session, request_id, "session.created", member)
    return token


async def end_session(session: AsyncSession, token: str, request_id: str) -> None:
    member_id = await session.scalar(
        delete(LoginSession).where(LoginSession.digest == digest(token)).returning(LoginSession.membership_id)
    )
    if member_id:
        log_event(session, request_id, "session.closed", await session.get(Membership, member_id))


async def current(session: AsyncSession, token: str, *, business_date: str | None = None) -> Actor:
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        raise Problem(401, "session_required")
    query = (
        select(Person, Workshop, Membership, LoginSession.area_id)
        .select_from(LoginSession)
        .join(Membership, LoginSession.membership_id == Membership.id)
        .join(Person, Person.id == Membership.person_id)
        .join(Workshop, Workshop.id == Membership.workshop_id)
    )
    record = (
        await session.execute(
            query.where(
                LoginSession.digest == digest(token),
                LoginSession.expires_at > now(),
                Membership.active,
                Person.active,
                Workshop.active,
            )
        )
    ).one_or_none()
    if not record:
        raise Problem(401, "session_required")
    person, shop, member, selected = record
    from ..factory.access import resolve
    from ..factory.files import allowed_files

    today = business_date or datetime.now(ZoneInfo(shop.timezone)).date().isoformat()
    scope = await resolve(session, member, selected)
    return Actor(
        person.id,
        person.name,
        shop.id,
        scope.display_name or shop.name,
        shop.timezone,
        today,
        scope.grants,
        scope.stations,
        await allowed_files(session, member, scope),
        scope.area_id,
        scope.areas,
        scope.factory_wide,
        scope.area_full,
        scope.roles,
    )
