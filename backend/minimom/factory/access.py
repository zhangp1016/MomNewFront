"""Resolve a fresh role/station intersection for this session on every request."""

from dataclasses import dataclass

from sqlalchemy import case, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..identity.tables import Membership
from .fields import ensure
from .roles import PILOT, grants_for
from .tables import Account, Area, AreaGrant, Factory, Station


def area_order():
    # Existing V0.80 deployments retain "main" as the first workshop code.
    return case((Area.code == "main", 0), else_=1), Area.code


@dataclass(frozen=True)
class Scope:
    grants: frozenset[str]
    stations: frozenset[str] | None
    area_id: str | None = None
    areas: tuple[str, ...] = ()
    factory_wide: bool = False
    area_full: bool = False
    roles: tuple[str, ...] = ()
    display_name: str | None = None


FACTORY_RIGHTS = {"people.manage", "workshop.edit", "audit.read"}


def area_rights(grant, account, member) -> set[str]:
    # Existing V0.80 employees keep their pre-migration ceiling until explicitly re-authorized.
    rights = set(grants_for(grant.roles))
    if account.roles:
        rights.intersection_update(member.grants)
    return rights - FACTORY_RIGHTS


async def resolve(
    db: AsyncSession,
    member: Membership,
    selected: str | None,
    *,
    signing_in: bool = False,
    terminal: str | None = None,
) -> Scope:
    account = await db.scalar(select(Account).where(Account.membership_id == member.id))
    legacy_stations = None if member.station_ids is None else frozenset(member.station_ids)
    if not account:
        # Ticket-only preview and external read adapters retain the v1 contract.
        return Scope(frozenset(member.grants), legacy_stations)
    factory = member.workshop_id
    directory = (
        await db.execute(
            select(Area.id, Area.active, Area.name, Factory.name.label("factory_name"))
            .join(Factory)
            .where(Area.factory_id == factory)
            .order_by(*area_order())
        )
    ).all()
    ids = tuple(a.id for a in directory if a.active)
    assignments = {
        g.area_id: g for g in await db.scalars(select(AreaGrant).where(AreaGrant.account_id == account.id))
    }
    wide = not assignments and legacy_stations is None and bool(account.roles)
    target = ids
    if assignments:
        target = tuple(a for a in ids if a in assignments)
    elif not wide and legacy_stations is not None:
        linked = set(
            await db.scalars(
                select(Station.area_id).where(Station.workshop_id == factory, Station.id.in_(legacy_stations))
            )
        )
        target = tuple(a for a in ids if a in linked)
    if signing_in:
        selected = terminal if terminal in target else account.last_area_id
        if selected not in target:
            selected = None
    # A session scoped to the last workshop must regain the factory toolbar after
    # another administrator deletes the other (empty) workshops.
    if wide and len(directory) == 1 and selected in target:
        selected = None
    if not wide and not selected and target:
        selected = target[0]
    if assignments and not target:
        ensure(False, "no_active_area", 403)
    if selected:
        ensure(selected in target, "area_denied", 403)
    grant = assignments.get(selected)
    roles = tuple(grant.roles if grant else account.roles)
    rights = area_rights(grant, account, member) if grant else set(member.grants)
    # Existing full administrators retain all management tools after an additive upgrade.
    # Other persisted grant ceilings only change on explicit role assignment.
    if wide and roles == ("admin",) and "people.manage" in rights:
        rights.update(PILOT)
    allowed = grant.station_ids if grant else legacy_stations
    full = allowed is None
    if selected:
        # Selection is also enforced on the server, even for an administrator.
        sids = await db.scalars(
            select(Station.id).where(Station.workshop_id == factory, Station.area_id == selected)
        )
        stations = frozenset(s for s in sids if full or s in allowed)
        if full and len(directory) == 1:
            stations = None
        rights.difference_update(FACTORY_RIGHTS)
    else:
        stations = legacy_stations
    display = next((a.name for a in directory if a.id == selected), None)
    if not display and directory:
        display = directory[0].name if len(directory) == 1 else directory[0].factory_name
    return Scope(frozenset(rights), stations, selected, target, wide, full, roles, display)


def qualified(station: Station, roles: list[str], ids: list[str] | None) -> bool:
    permitted = "operator" in roles or "admin" in roles or (station.kind == "qc" and "quality" in roles)
    return permitted and (ids is None or station.id in ids)


def runs_station(account: Account, member: Membership, grants: dict, station: Station) -> bool:
    """Resolve the operator's grant at the target station, not the supervisor's area."""
    assignment = grants.get(station.area_id)
    if grants and not assignment:
        return False
    roles = assignment.roles if assignment else account.roles
    ids = assignment.station_ids if assignment else member.station_ids
    return qualified(station, roles, ids)
