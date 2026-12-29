from typing import Annotated, Literal

from pydantic import Field
from sqlalchemy import delete, func, or_, select

from ..identity.tables import Membership, Workshop
from .access import qualified
from .accounts import create_staff, encode, revoke
from .areas import area_for
from .context import Action, Job
from .equipment import check_retirement
from .fields import Code, Id, Input, Login, Name, Password, ensure
from .installation_types import catalog, find, profile_id
from .layouts import check_station_plan, latest
from .roles import ROLES, grants_for
from .tables import Account, Area, AreaGrant, Station, Task


class AreaAccess(Input):
    areaId: Id
    roles: Annotated[list[Id], Field(min_length=1, max_length=9)]
    stationIds: Annotated[list[Id], Field(min_length=1, max_length=200)] | None


async def check_roles(job: Job, roles, stations, area_id=None):
    ensure(roles and set(roles) <= ROLES.keys() and len(set(roles)) == len(roles), "invalid_roles", 422)
    if area_id:
        ensure(area_id in job.actor.areas, "area_denied", 403)
    if stations is not None:
        ensure(len(set(stations)) == len(stations), "duplicate_station", 422)
        for sid in stations:
            station = await job.station(sid)
            ensure(not area_id or station.area_id == area_id, "station_denied", 403)


class SavePerson(Action):
    right = "people.manage"
    kind: Literal["person.save"]
    id: Id | None = None
    code: Code
    name: Name
    login: Login
    roles: Annotated[list[Id], Field(max_length=9)] = []
    stationIds: Annotated[list[Id], Field(max_length=200)] | None = None
    assignments: Annotated[list[AreaAccess], Field(max_length=100)] = []
    password: Password | None = None

    async def execute(self, job: Job):
        roles = set(self.roles).union(*(a.roles for a in self.assignments))
        ensure("display" not in roles or roles == {"display"}, "display_exclusive", 422)
        if self.assignments:
            ensure(not self.roles and self.stationIds is None, "invalid_roles", 422)
            ensure(len({x.areaId for x in self.assignments}) == len(self.assignments), "duplicate_area", 422)
            for x in self.assignments:
                await check_roles(job, x.roles, x.stationIds, x.areaId)
        else:
            ensure("stationIds" in self.model_fields_set, "invalid_roles", 422)
            await check_roles(job, self.roles, self.stationIds)
        aliases = (self.code.lower(), self.login)
        duplicate = await job.db.scalar(
            select(Account.id)
            .join(Membership)
            .where(
                Account.workshop_id == job.shop,
                Membership.person_id != self.id,
                or_(func.lower(Account.code).in_(aliases), Account.login.in_(aliases)),
            )
        )
        ensure(not duplicate, "duplicate_record")
        stations = [] if self.assignments else self.stationIds
        previous = ""
        if not self.id:
            ensure(self.password, "password_required", 422)
            person, _, account = await create_staff(
                job.db,
                job.shop,
                self.name,
                self.code,
                self.login,
                await encode(self.password),
                self.roles,
                stations,
            )
        else:
            person, member, account = await job.employee(self.id)
            ensure(
                "admin" not in account.roles and person.id != job.actor.person_id, "protected_account", 403
            )
            await check_assignments(job, person.id, self.roles, self.stationIds, self.assignments)
            previous_grants = (
                await job.db.scalars(select(AreaGrant).where(AreaGrant.account_id == account.id))
            ).all()
            previous = await auth_summary(job, account.roles, member.station_ids, previous_grants)
            person.name = self.name
            account.code = self.code
            account.login = self.login
            account.roles = self.roles
            account.last_area_id = None
            if self.password:
                account.password_hash = await encode(self.password)
                account.failures = account.retry_at = 0
            member.grants = grants_for(self.roles)
            member.station_ids = stations
            await job.db.execute(delete(AreaGrant).where(AreaGrant.account_id == account.id))
            await revoke(job.db, member)
        for x in self.assignments:
            job.db.add(
                AreaGrant(account_id=account.id, area_id=x.areaId, roles=x.roles, station_ids=x.stationIds)
            )
        current = await auth_summary(job, self.roles, self.stationIds, self.assignments)
        change = (previous[:136] + " → ") if previous and previous != current else ""
        return person.id, f"{'更新' if self.id else '新增'}人员 {self.code} · {self.name} · {change}{current}"


async def auth_summary(job, roles, stations, assignments):
    names = dict((await job.db.execute(select(Area.id, Area.code).where(Area.factory_id == job.shop))).all())
    codes = dict(
        (await job.db.execute(select(Station.id, Station.code).where(Station.workshop_id == job.shop))).all()
    )

    def label(scope, ids, members):
        locations = (
            "全部工位" if ids is None else "、".join(sorted(codes.get(i, "已停用") for i in ids)) or "未分配"
        )
        return f"{scope} · {'、'.join(ROLES[r][0] for r in sorted(members))} · {locations}"

    return " / ".join(
        sorted(
            label(names[x.areaId], x.stationIds, x.roles)
            if isinstance(x, AreaAccess)
            else label(names[x.area_id], x.station_ids, x.roles)
            for x in assignments
        )
    ) or label("全厂", stations, roles)


async def check_assignments(
    job: Job, person_id: str, roles: list[str], stations: list[str] | None, assignments=()
):
    by_area = {x.areaId: x for x in assignments}

    def retained(station):
        if not by_area:
            return qualified(station, roles, stations)
        grant = by_area.get(station.area_id)
        return grant and qualified(station, grant.roles, grant.stationIds)

    work = await job.db.scalars(
        select(Station)
        .join(Task, Task.station_id == Station.id)
        .where(
            Task.workshop_id == job.shop,
            Task.operator_id == person_id,
            Task.state.in_(["ready", "running", "blocked"]),
        )
    )
    ensure(all(retained(station) for station in work), "handover_required")
    rows = await job.db.scalars(
        select(Station).where(Station.workshop_id == job.shop, Station.owner_id == person_id)
    )
    for station in rows:
        if not retained(station):
            station.owner_id = None


class PersonStatus(Action):
    right = "people.manage"
    kind: Literal["person.status"]
    id: Id
    active: bool

    async def execute(self, job: Job):
        person, member, account = await job.employee(self.id)
        ensure("admin" not in account.roles and person.id != job.actor.person_id, "protected_account", 403)
        if not self.active:
            await check_assignments(job, self.id, [], [])
        member.active = self.active
        await revoke(job.db, member)
        return person.id, ("启用" if self.active else "停用") + f"人员 {account.code} · {person.name}"


class RenameWorkshop(Action):
    right = "workshop.edit"
    kind: Literal["workshop.rename"]
    name: Name

    async def execute(self, job: Job):
        area = await area_for(job)
        area.name = self.name
        shop = await job.db.get(Workshop, job.shop)
        shop.name = self.name
        return job.shop, f"更新车间名称 · {self.name}"


class SaveStation(Action):
    right = "layout.edit"
    kind: Literal["station.save"]
    id: Id | None = None
    areaId: Id | None = None
    name: Name
    code: Code
    type: Literal["mill", "lathe", "drill", "qc", "manual"]
    stationProfileId: Id | None = None
    x: Annotated[float, Field(ge=-40, le=40, allow_inf_nan=False)]
    z: Annotated[float, Field(ge=-40, le=40, allow_inf_nan=False)]
    angle: Annotated[int, Field(ge=-360, le=360)]
    active: bool = True

    async def execute(self, job: Job):
        if self.id:
            station = await job.station(self.id, active=False)
            ensure(not self.areaId or station.area_id == self.areaId, "station_area_fixed")
            await area_for(job, station.area_id)
            key = self.stationProfileId or (profile_id(station) if self.type == station.kind else self.type)
            changed = profile_id(station) != key or station.kind != self.type
            if not self.active or changed:
                await check_retirement(job, station, protect_routes=changed)
                station.owner_id = None
            changing = changed or (not station.active and self.active)
        else:
            ensure(job.actor.area_full, "station_denied", 403)
            area = await area_for(job, self.areaId)
            station = Station(workshop_id=job.shop, area_id=area.id, creation_source="independent")
            key, changed, changing = self.stationProfileId or self.type, True, True
        profile = find((await catalog(job))["stations"], key, active=changing)
        ensure(not changed or profile["family"] == self.type, "station_type_mismatch")
        station.profile_id = key
        if self.active and not await latest(job.db, job.shop, station.area_id):
            ensure(abs(self.x) <= 10.5 and abs(self.z) <= 9.5, "layout_outside", 422)
            for other in await job.db.scalars(
                select(Station).where(
                    Station.workshop_id == job.shop, Station.area_id == station.area_id, Station.active
                )
            ):
                if other.id != self.id:
                    ensure((other.x - self.x) ** 2 + (other.z - self.z) ** 2 >= 4, "position_occupied")
        station.code = self.code
        station.name = self.name
        station.kind = self.type
        station.x = self.x
        station.z = self.z
        station.angle = self.angle
        station.active = self.active
        await job.put(station)
        await check_station_plan(job, station.area_id)
        return station.id, f"工位 {self.code} · {self.name} ({self.x:g}, {self.z:g})"


class AssignStation(Action):
    right = "people.manage"
    kind: Literal["station.assign"]
    id: Id
    personId: Id | None

    async def execute(self, job: Job):
        station = await job.station(self.id)
        owner = await job.operator(self.personId, station.id) if self.personId else None
        station.owner_id = self.personId
        return station.id, f"{station.code} 默认负责人 · " + (owner.name if owner else "未分配")


class StationTemplate(Action):
    right = "layout.edit"
    kind: Literal["station.template"]
    areaId: Id | None = None

    async def execute(self, job: Job):
        area = await area_for(job, self.areaId)
        existing = await job.db.scalar(select(Station.id).where(Station.area_id == area.id))
        ensure(not existing and job.actor.area_full, "invalid_state")
        profiles = (await catalog(job))["stations"]
        names = {key: find(profiles, key)["name"] for key in ("mill", "lathe", "qc")}
        codes = set(await job.db.scalars(select(Station.code).where(Station.workshop_id == job.shop)))
        for index, (x, z, kind) in enumerate(
            [
                (-6, 6, "mill"),
                (-6, 0, "mill"),
                (6, 0, "lathe"),
                (-6, -6, "mill"),
                (6, 6, "lathe"),
                (6, -6, "qc"),
            ],
            1,
        ):
            code = f"CNC-{index:02d}" if kind != "qc" else "QC-01"
            if code in codes:
                code = f"{area.code[:32]}-{code}"
            job.db.add(
                Station(
                    workshop_id=job.shop,
                    area_id=area.id,
                    name=names[kind],
                    code=code,
                    kind=kind,
                    creation_source="template",
                    x=x,
                    z=z,
                    angle=0 if kind == "qc" else 30 if x < 0 else -12,
                )
            )
        await job.db.flush()
        await check_station_plan(job, area.id)
        return area.id, f"{area.name} · 按机加工布局创建 6 个工位"
