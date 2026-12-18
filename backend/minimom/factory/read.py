"""Scope first, then project the same records for the workbench and public contracts."""

from datetime import UTC, datetime

from fastapi import APIRouter, Request
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import API
from ..identity.api import Principal
from ..identity.service import Actor
from ..identity.tables import Membership, Person
from ..modules import Query
from ..order_queries import order_rows
from ..paging import Pager
from .access import FACTORY_RIGHTS, area_order, area_rights, runs_station
from .context import iso
from .devices import channel_info, channels, outstanding, overview
from .fields import ensure
from .fulfillment import Fulfillment
from .layouts import layout_data
from .library import Library
from .roles import templates
from .tables import Account, Area, AreaGrant, Change, Factory, OrderDraft, Station, Workspace

router = APIRouter(prefix=API + "/workshops/{workshop_id}", tags=["factory"])


async def begin(db: AsyncSession, workshop_id: str) -> int:
    if db.get_bind().dialect.name == "sqlite":
        await db.execute(text("BEGIN"))
    revision = await db.scalar(
        select(Workspace.revision).where(Workspace.workshop_id == workshop_id).with_for_update(read=True)
    )
    ensure(revision is not None, "module_not_connected", 503)
    return revision


def station_item(s: Station):
    manual = s.kind == "qc"
    return {
        "id": s.id,
        "code": s.code,
        "name": s.name,
        "state": ("manual" if manual else "unknown") if s.active else "offline",
        "quality": ("manual" if manual else "missing") if s.active else "offline",
    }


class Book(Fulfillment, Library):
    def __init__(self, db: AsyncSession, actor: Actor, revision: int):
        self.db = db
        self.actor = actor
        self.shop = actor.workshop_id
        self.revision = revision
        self.compact = False
        self.meta = {"workshopId": self.shop, "asOf": datetime.now(UTC).isoformat()}

    def can(self, grant: str):
        return grant in self.actor.grants

    async def rows(self, table):
        return list(
            await self.db.scalars(select(table).where(table.workshop_id == self.shop).order_by(table.id))
        )

    async def load(self, operation: str = "workspace"):
        self.stations = {s.id: s for s in await self.rows(Station) if self.actor.can_view_station(s.id)}
        self.channels = {}
        if operation in {"workspace", "listStations"} and self.can("stations.read"):
            self.channels = await channels(self.db, self.actor, list(self.stations))
        self.measured = int(datetime.now(UTC).timestamp() * 1000)
        if operation == "listStations":
            return
        self.people = {
            p.id: p.name
            for p in await self.db.scalars(
                select(Person).join(Membership).where(Membership.workshop_id == self.shop)
            )
        }

        await self.load_library()
        if operation in {
            "listOrders",
            "orderSummary",
            "orderDetail",
            "listTasks",
            "readPackage",
            "readUsage",
        } or (operation == "workspace" and (self.can("orders.read") or self.can("tasks.read"))):
            await self.load_orders(history=operation == "workspace")

    async def workbench(self):
        from .appearances import choices

        self.appearances = await choices(self.db, self.shop, limit=10) if self.can("models.read") else {}
        data = {**self.meta, "revision": self.revision}
        await self.directory_data()
        if self.can("products.read"):
            from .tables import Product

            data["productCatalog"] = {
                "compact": self.compact,
                "active": await self.db.scalar(
                    select(func.count())
                    .select_from(Product)
                    .where(Product.workshop_id == self.shop, Product.active)
                ),
            }
        plant = await self.db.get(Factory, self.shop)
        directory = (
            await self.db.scalars(select(Area).where(Area.factory_id == self.shop).order_by(*area_order()))
        ).all()
        data["factory"] = {
            "id": self.shop,
            "name": plant.name,
            "handoffMode": plant.handoff_mode,
            "areaId": self.actor.area_id,
            "factoryWide": self.actor.factory_wide,
            "areaFull": self.actor.area_full,
            "roles": list(self.actor.roles),
            "areaAccess": [
                {"areaId": a.area_id, "grants": sorted(a.grants), "full": a.area_full, "roles": list(a.roles)}
                for a in self.actor.parts
            ],
            "multi": sum(a.active for a in directory) > 1
            if self.actor.factory_wide
            else len(self.actor.areas) > 1,
        }
        data["areas"] = [
            {"id": a.id, "name": a.name, "code": a.code, "type": a.kind, "active": a.active}
            for a in directory
            if a.id in self.actor.areas or self.can("workshop.edit")
        ]
        if self.can("stations.read"):
            data.update(await layout_data(self))
            pending = await outstanding(self.db, self.actor, list(self.stations))
            data["channels"] = [
                channel_info(c, self.actor.at_station(c.station_id)) for c in self.channels.values()
            ]
            data["stations"] = [
                {
                    **station_item(s),
                    **overview(self.channels.get(s.id), self.measured),
                    "openCases": pending.get(s.id, 0),
                    "areaId": s.area_id,
                    "type": s.kind,
                    "x": s.x,
                    "z": s.z,
                    "angle": s.angle,
                    "active": s.active,
                    "ownerId": s.owner_id,
                    "owner": self.people.get(s.owner_id),
                }
                for s in sorted(self.stations.values(), key=lambda s: s.code)
            ]
        if self.can("people.manage") or self.can("tasks.assign"):
            permissions = {}
            for g in await self.db.scalars(
                select(AreaGrant).join(Account).where(Account.workshop_id == self.shop)
            ):
                permissions.setdefault(g.account_id, {})[g.area_id] = g
            rows = (
                await self.db.execute(
                    select(Person, Membership, Account)
                    .select_from(Membership)
                    .join(Person, Person.id == Membership.person_id)
                    .join(Account, Account.membership_id == Membership.id)
                    .where(Membership.workshop_id == self.shop)
                    .order_by(Account.code)
                )
            ).all()
            if self.can("people.manage"):
                data["roles"] = templates()
                data["factoryRights"] = sorted(FACTORY_RIGHTS)
                enabled = {a.id for a in directory if a.active}
                data["people"] = [
                    {
                        "id": p.id,
                        "name": p.name,
                        "code": a.code,
                        "login": a.login,
                        "roles": [] if a.id in permissions else a.roles,
                        "effective": sorted(m.grants)
                        if p.active and m.active and a.id not in permissions
                        else [],
                        "assignments": [
                            {
                                "areaId": g.area_id,
                                "roles": g.roles,
                                "stationIds": g.station_ids,
                                "effective": sorted(area_rights(g, a, m))
                                if p.active and m.active and g.area_id in enabled
                                else [],
                            }
                            for g in permissions.get(a.id, {}).values()
                        ],
                        "active": p.active and m.active,
                        "stationIds": [] if a.id in permissions else m.station_ids,
                    }
                    for p, m, a in rows
                ]
            data["operators"] = [
                {
                    "id": p.id,
                    "name": p.name,
                    "code": a.code,
                    "stationIds": permitted,
                }
                for p, m, a in rows
                if p.active
                and m.active
                and "admin" not in a.roles
                and (
                    permitted := [
                        st.id
                        for st in self.stations.values()
                        if st.active
                        and self.actor.permits(st.id, "tasks.assign")
                        and runs_station(a, m, permissions.get(a.id, {}), st)
                    ]
                )
            ]
        if self.can("orders.plan") and self.actor.stations is None:
            data["drafts"] = [
                {**item.payload, "id": item.id, "savedAt": iso(item.saved_at)}
                for item in await self.db.scalars(
                    select(OrderDraft)
                    .where(OrderDraft.workshop_id == self.shop, OrderDraft.author_id == self.actor.person_id)
                    .order_by(OrderDraft.saved_at.desc())
                )
            ]
        if self.can("audit.read") and self.actor.stations is None:
            events = await self.db.scalars(
                select(Change)
                .where(Change.workshop_id == self.shop)
                .order_by(Change.revision.desc())
                .limit(100)
            )
            data["changes"] = [
                {
                    "id": e.entity_id,
                    "kind": e.action,
                    "description": e.description,
                    "actor": e.actor_name,
                    "revision": e.revision,
                    "at": iso(e.recorded_at),
                }
                for e in events
            ]
        return {**data, **self.library_data(), **self.live_orders()}

    def project(self, query: Query, pager: Pager):
        if query.operation == "listStations":
            items = [
                {**station_item(s), **overview(self.channels.get(s.id), self.measured)}
                for s in sorted(self.stations.values(), key=lambda s: s.code)
            ]
            return pager.page(self.actor, query, items, self.meta)
        op = query.operation
        path = query.path
        if op in {"listOrders", "orderSummary"}:
            return order_rows(self.actor, query, [row[0] for row in self.orders.values()], self.meta, pager)
        if op == "listTasks":
            return pager.page(self.actor, query, list(self.work.values()), self.meta)
        if op == "listProducts":
            return pager.page(self.actor, query, [self.product(p) for p in self.products.values()], self.meta)
        if op == "readResources":
            items = []
            for resource in self.resources.values():
                if query.params.get("type", resource.kind) != resource.kind:
                    continue
                row = self.spec(resource)
                criteria = {k: query.params[k] for k in ("purpose", "target") if k in query.params}
                if criteria and not any(
                    all(model.get(k) == v for k, v in criteria.items()) for model in row["models"]
                ):
                    continue
                items.append(row)
            return pager.page(self.actor, query, items, self.meta)
        item = None
        if op == "orderDetail" and path["orderId"] in self.orders:
            item = self.detail(path["orderId"])
        if op == "versionDetail" and path["versionId"] in self.allowed_versions:
            item = self.version(self.allowed_versions[path["versionId"]])
        if op == "readProductFiles" and path["productId"] in self.products:
            item = self.evidence(self.products[path["productId"]])
        if op == "readPackage":
            version = next(
                (v for v in self.allowed_versions.values() if v.package_id == path["packageId"]), None
            )
            if version:
                item = self.package(version)
        if op == "readModel":
            model = self.models.get(path["modelVersionId"])
            if model and model.resource_id == path["resourceId"]:
                item = self.model(model)
        if op == "readUsage" and path["taskId"] in self.work:
            item = self.usage(path["taskId"])
        if op == "readSetups" and path["versionId"] in self.allowed_versions:
            item = self.setups(self.allowed_versions[path["versionId"]], path["operationId"])
        if op == "readArchive" and path["manifestId"] in self.manifests:
            item = self.manifest(self.manifests[path["manifestId"]])
        if op == "readSetupInput":
            for manifest in self.manifests.values():
                if manifest.setup_id == path["setupRevisionId"] and all(
                    query.params[k] == manifest.payload[k] for k in ("purpose", "target")
                ):
                    item = self.manifest(manifest)
                    break
        ensure(item is not None, "not_found", 404)
        return {**self.meta, "item": item}


class FactoryReader:
    def __init__(self):
        self.pager = Pager()

    async def read(self, actor: Actor, query: Query, db: AsyncSession) -> dict:
        book = Book(db, actor, await begin(db, actor.workshop_id))
        await book.load(query.operation)
        return book.project(query, self.pager.at(book.revision))


@router.get("/workspace")
async def workspace(request: Request, actor: Principal, workshop_id: str) -> dict:
    ensure(actor.workshop_id == workshop_id and actor.grants, "access_denied", 403)
    compact = request.query_params.multi_items() == [("catalog", "compact")]
    ensure(not request.query_params or compact, "invalid_query", 422)
    async with request.app.state.database.sessions() as db:
        book = Book(db, actor, await begin(db, workshop_id))
        book.compact = compact
        await book.load()
        from ..model_planner import capability

        data = await book.workbench()
        for channel in data.get("channels", []):
            source = request.app.state.mdc.get(channel["id"])
            if source and source.matches(book.channels[channel["stationId"]]):
                channel["adapter"] = source.public()
        data["assistant"] = capability(request.app.state.settings, actor)
        return data


@router.get("/revision")
async def revision(request: Request, actor: Principal, workshop_id: str) -> dict:
    ensure(actor.workshop_id == workshop_id and actor.grants, "access_denied", 403)
    async with request.app.state.database.sessions() as db:
        return {"revision": await begin(db, workshop_id)}
