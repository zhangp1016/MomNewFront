"""Common transaction context. All mutations resolve IDs inside the caller's workshop."""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import ClassVar

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..identity.service import Actor
from ..identity.tables import Membership, Person
from .access import runs_station
from .fields import Input, ensure, record
from .tables import Account, AreaGrant, Asset, Resource, ResourceModel, Station


def iso(seconds: int) -> str:
    return datetime.fromtimestamp(seconds, UTC).isoformat()


@dataclass
class Job:
    db: AsyncSession
    actor: Actor
    revision: int
    mdc: dict | None = None

    @property
    def shop(self):
        return self.actor.workshop_id

    def require(self, right: str):
        self.actor = self.actor.for_right(right)

    def check_station(self, station_id: str):
        ensure(self.actor.can_view_station(station_id), "station_denied", 403)

    async def station(self, station_id: str, *, active: bool = True):
        self.check_station(station_id)
        item = await self.get(Station, station_id)
        ensure(not active or item.active, "inactive_station")
        return item

    async def get(self, table, item_id: str):
        row = await record(self.db, table, self.shop, item_id)
        if self.actor.stations is not None:
            if table is Asset:
                ensure(self.actor.can_view_asset(row.area_id, row.station_id), "station_denied", 403)
            if table in (Resource, ResourceModel):
                # Mirror the catalog: an unstocked spec is visible, but a spec held
                # exclusively at other stations cannot be edited by guessing its ID.
                spec_id = row.id if table is Resource else row.resource_id
                assigned = (
                    await self.db.execute(
                        select(Asset.area_id, Asset.station_id).where(
                            Asset.workshop_id == self.shop, Asset.resource_id == spec_id
                        )
                    )
                ).all()
                ensure(
                    not assigned or any(self.actor.can_view_asset(*placement) for placement in assigned),
                    "station_denied",
                    403,
                )
        return row

    async def put(self, row):
        self.db.add(row)
        await self.db.flush()
        return row

    async def employee(self, person_id: str):
        row = (
            await self.db.execute(
                select(Person, Membership, Account)
                .select_from(Membership)
                .join(Account, Account.membership_id == Membership.id)
                .join(Person, Person.id == Membership.person_id)
                .where(Membership.workshop_id == self.shop, Membership.person_id == person_id)
                .with_for_update(of=Account)
            )
        ).one_or_none()
        ensure(row is not None, "not_found", 404)
        return row

    async def operator(self, person_id: str, station_id: str):
        person, member, account = await self.employee(person_id)
        station = await self.station(station_id)
        grants = {
            g.area_id: g
            for g in await self.db.scalars(select(AreaGrant).where(AreaGrant.account_id == account.id))
        }
        ensure(
            person.active and member.active and runs_station(account, member, grants, station),
            "operator_unavailable",
        )
        return person


class Action(Input):
    right: ClassVar[str]

    async def execute(self, job: Job) -> tuple[str, str]:
        raise NotImplementedError
