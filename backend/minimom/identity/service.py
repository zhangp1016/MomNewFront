"""Credentials are opaque. A session references a membership, never a copy of its permissions."""

import hashlib
import re
import secrets
from dataclasses import dataclass, replace
from datetime import datetime
from zoneinfo import ZoneInfo

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import Settings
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
    parts: tuple["Actor", ...] = ()

    @property
    def display_only(self) -> bool:
        return self.roles == ("display",) and self.grants == {"wallboard.read"}

    def for_right(self, right: str) -> "Actor":
        """Only stations, files and secondary rights from the qualifying areas."""
        self.require(right, self.workshop_id)
        if not self.parts:
            return self
        parts = tuple(a for a in self.parts if right in a.grants)
        if len(parts) == 1:
            return parts[0]
        if not parts:
            raise Problem(403, "access_denied")
        if parts == self.parts:
            return self
        return replace(
            self,
            grants=frozenset().union(*(a.grants for a in parts)),
            stations=frozenset().union(*(a.stations for a in parts)),
            files=frozenset().union(*(a.files for a in parts)),
            areas=tuple(a.area_id for a in parts),
            area_full=all(a.area_full for a in parts),
            parts=parts,
        )

    def at_station(self, station_id: str) -> "Actor":
        if not self.parts and self.can_view_station(station_id):
            return self
        for part in self.parts:
            if part.can_view_station(station_id):
                return part
        raise Problem(403, "station_denied")

    def at_area(self, area_id: str) -> "Actor":
        if not self.parts and area_id in self.areas and (self.area_id is None or self.area_id == area_id):
            return self
        for part in self.parts:
            if part.area_id == area_id:
                return part
        raise Problem(403, "area_denied")

    def permits(self, station_id: str, right: str) -> bool:
        return self.can_view_station(station_id) and right in self.at_station(station_id).grants

    def can_view_station(self, station_id: str) -> bool:
        return self.stations is None or station_id in self.stations

    def can_view_asset(self, area_id: str | None, station_id: str | None) -> bool:
        if self.parts:
            return any(a.can_view_asset(area_id, station_id) for a in self.parts)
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
    session: AsyncSession,
    member_id: str | None,
    settings: Settings,
    request_id: str,
    terminal: str | None = None,
) -> tuple[str | None, int]:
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
        return None, 0
    from ..factory.access import resolve

    scope = await resolve(session, member, None, signing_in=True, terminal=terminal)
    # Only the exclusive read-only role may use a separately configured duration.
    # A normal user who visits the display URL keeps their normal expiry.
    minutes = settings.session_minutes
    if scope.roles == ("display",) and scope.grants == {"wallboard.read"}:
        minutes = settings.display_session_minutes or minutes
    ttl = minutes * 60
    token = secrets.token_urlsafe(32)
    session.add(
        LoginSession(
            digest=digest(token), membership_id=member.id, expires_at=now() + ttl, area_id=scope.area_id
        )
    )
    log_event(session, request_id, "session.created", member)
    return token, ttl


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
    parts = []
    for part in scope.parts:
        parts.append(
            Actor(
                person.id,
                person.name,
                shop.id,
                scope.display_name or shop.name,
                shop.timezone,
                today,
                part.grants,
                part.stations,
                await allowed_files(session, member, part),
                part.area_id,
                part.areas,
                False,
                part.area_full,
                part.roles,
            )
        )
    return Actor(
        person.id,
        person.name,
        shop.id,
        scope.display_name or shop.name,
        shop.timezone,
        today,
        scope.grants,
        scope.stations,
        frozenset().union(*(p.files for p in parts))
        if parts
        else await allowed_files(session, member, scope),
        scope.area_id,
        scope.areas,
        scope.factory_wide,
        scope.area_full,
        scope.roles,
        tuple(parts),
    )
