"""Scope first, then project the same records for the workbench and public contracts."""

import asyncio
import gzip
import zlib
from collections import OrderedDict, defaultdict
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response
from pydantic import Field
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import API
from ..decisions.evidence import attach_attention
from ..identity.api import Principal
from ..identity.service import Actor
from ..identity.tables import Membership, Person
from ..modules import Query
from ..order_queries import order_rows
from ..paging import Pager
from .access import FACTORY_RIGHTS, area_order, area_rights, runs_station
from .context import iso
from .devices import channel_info, channels, outstanding, overview
from .documents import may_read_task_files, task_files
from .fields import Id, Input, ensure
from .fulfillment import Fulfillment
from .installation_types import defaults, profile_id
from .layouts import layout_data
from .library import Library
from .model_access import (
    AccessPreview,
    PreviewResult,
    check_admin,
    manages_sharing,
    resolve_versions,
    sharing_info,
)
from .numbering import number_rules
from .roles import templates
from .tables import (
    Account,
    Area,
    AreaGrant,
    Batch,
    Change,
    Delivery,
    Factory,
    FileRevision,
    Handoff,
    Line,
    Order,
    OrderDraft,
    Product,
    Station,
    Task,
    Trace,
    Usage,
    Version,
    Workspace,
)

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
    manual = s.kind in ("qc", "manual")
    return {
        "id": s.id,
        "code": s.code,
        "name": s.name,
        "state": ("manual" if manual else "unknown") if s.active else "offline",
        "quality": ("manual" if manual else "missing") if s.active else "offline",
    }


class ProductionIndexes:
    """Share only file-free production rows between equivalent scopes at the same revision.

    Private drafts, file access, preferences, operator directories, telemetry and account
    details are rebuilt per request. Scoped accounts never share an index with anyone.
    """

    def __init__(self):
        self.entries = OrderedDict()
        self.lock = asyncio.Lock()
        # Bound SQLite worker contention without delaying sign-in or commands.
        self.page_slots = asyncio.Semaphore(3)

    async def get(self, book):
        a = book.actor
        scope = (
            a
            if a.parts or a.stations is not None
            else (book.shop, a.grants, a.areas, a.area_id, a.factory_wide, a.business_date, a.timezone)
        )
        key = (book.revision, scope)
        async with self.lock:
            if key not in self.entries:
                await book.load_orders(history=True)
                self.entries[key] = (EncodedIndex(book.production()), dict(book.package_batches))
                if len(self.entries) > 4:
                    self.entries.popitem(last=False)
            self.entries.move_to_end(key)
            return self.entries[key]


class EncodedIndex:
    """A non-empty JSON object prefix. Finish a private stream with fresh workspace data."""

    def __init__(self, rows):
        self.prefix = JSONResponse(rows).body[:-1] + b","
        self.encoder = zlib.compressobj(2, wbits=31)
        self.compressed = self.encoder.compress(self.prefix)

    def combine(self, body, compressed):
        if compressed:
            stream = self.encoder.copy()
            return self.compressed + stream.compress(body[1:]) + stream.flush()
        return self.prefix + body[1:]


def production_response(request, data, index=None):
    body = JSONResponse(data).body
    accepted = {x.strip() for x in request.headers.get("accept-encoding", "").split(",")}
    zipped = "gzip" in accepted and (index is not None or len(body) > 32768)
    if index is not None:
        body = index.combine(body, zipped)
    elif zipped:
        body = gzip.compress(body, compresslevel=2, mtime=0)
    headers = {"Vary": "Accept-Encoding"}
    if zipped:
        headers["Content-Encoding"] = "gzip"
    return Response(body, media_type="application/json", headers=headers)


class Book(Fulfillment, Library):
    def __init__(self, db: AsyncSession, actor: Actor, revision: int):
        self.db = db
        self.actor = actor
        self.shop = actor.workshop_id
        self.revision = revision
        self.compact = False
        self.indexed = False
        self.indexes = None
        self.index_rows = None
        self.order_ids = None
        self.cancelled = []
        self.meta = {"workshopId": self.shop, "asOf": datetime.now(UTC).isoformat()}

    def can(self, grant: str):
        return grant in self.actor.grants

    async def rows(self, table):
        sql = select(table).where(table.workshop_id == self.shop)
        if self.order_ids is not None:
            lines = select(Line.id).where(Line.order_id.in_(self.order_ids))
            lots = select(Batch.id).where(Batch.line_id.in_(lines))
            if table is Order:
                sql = sql.where(Order.id.in_(self.order_ids))
            elif table is Line:
                sql = sql.where(Line.order_id.in_(self.order_ids))
            elif table in (Batch, Delivery):
                sql = sql.where(table.line_id.in_(lines))
            elif table in (Task, Handoff, Trace):
                sql = sql.where(table.batch_id.in_(lots))
            elif table is Usage:
                sql = sql.where(Usage.task_id.in_(select(Task.id).where(Task.batch_id.in_(lots))))
        if self.indexed and table is Trace:
            # Include every quantity-changing event used by the compact order attention summary.
            sql = sql.where(
                Trace.action.in_(
                    (
                        "report",
                        "claim",
                        "block",
                        "transfer.receive",
                        "report.correct",
                        "first.reject",
                        "pass",
                        "scrap",
                        "rework",
                        "ship",
                        "delivery.correct",
                        "delivery.return",
                    )
                )
            )
        return list(await self.db.scalars(sql.order_by(table.id)))

    async def load(self, operation: str = "workspace"):
        self.stations = {s.id: s for s in await self.rows(Station) if self.actor.can_view_station(s.id)}
        self.channels = {}
        if (
            operation in {"workspace", "listStations"}
            and self.order_ids is None
            and self.can("stations.read")
        ):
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
            if self.indexed and self.indexes is not None:
                self.index_rows, batches = await self.indexes.get(self)
                self.package_batches = defaultdict(list, batches)
            else:
                await self.load_orders(history=operation == "workspace")

    async def workbench(self):
        from .appearances import choices

        self.appearances = await choices(self.db, self.shop, limit=10) if self.can("models.read") else {}
        data = {**self.meta, "revision": self.revision}
        await self.directory_data()
        if self.can("resources.edit") or self.can("assets.edit"):
            data["resourceNumbering"] = await number_rules(self.db, self.shop)
        if manages_sharing(self.actor):
            data["modelSharing"] = await sharing_info(self)
        if self.can("products.read"):
            data["productCatalog"] = {
                "compact": self.compact,
                "active": await self.db.scalar(
                    select(func.count())
                    .select_from(Product)
                    .where(Product.workshop_id == self.shop, Product.active)
                ),
            }
        plant = await self.db.get(Factory, self.shop)
        if self.can("resources.read") or self.can("stations.read"):
            data["typeCatalog"] = plant.installation_types or defaults()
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
            # The layout is also visible to station-only roles. Report installation
            # without exposing resource records or treating a floor model as a machine.
            installed = {
                a.station_id
                for a in self.assets.values()
                if a.active and a.station_id and self.resources[a.resource_id].kind == "machine"
            }
            data["stations"] = [
                {
                    **station_item(s),
                    **overview(self.channels.get(s.id), self.measured),
                    "openCases": pending.get(s.id, 0),
                    "areaId": s.area_id,
                    "type": s.kind,
                    "stationProfileId": profile_id(s),
                    "creationSource": s.creation_source or "legacy",
                    "machineInstalled": s.id in installed,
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
        ops = {} if self.index_rows is not None else self.production()
        return {**data, **self.library_data(), **ops}

    def production(self):
        ops = self.live_orders()
        if self.can("orders.detail") and self.can("tasks.read"):
            attach_attention(ops.get("orders", ()), ops.get("transfers", ()), self.actor)
        if self.indexed:
            ops["productionIndex"] = {"pageSize": 36}
            # The complete task rows are shared by the shop, quick search and the attention counters.
            # Avoid duplicating them for each lot. The web client rejoins these opaque IDs.
            task_ids = {t["id"] for t in ops.get("tasks", [])}
            for o in ops.get("orders", []):
                for line in o.get("items", []):
                    for lot in line["batches"]:
                        if all(t["id"] in task_ids for t in lot["tasks"]):
                            lot["taskKeys"] = [t["id"] for t in lot.pop("tasks")]
                        lot["records"] = (
                            [e for e in lot["records"] if e["kind"] == "report"] if lot["hold"] else []
                        )
                o.pop("note", None)
                o.pop("adjustments", None)
                if "deliveries" in o:
                    o["deliveries"] = [
                        {"number": x["number"], "shippedOn": x["shippedOn"]} for x in o["deliveries"]
                    ]
            for t in ops.get("tasks", []):
                t["records"] = t["records"][:1]
        return ops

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
    index = sorted(request.query_params.multi_items()) == [("catalog", "compact"), ("operations", "index")]
    compact = index or request.query_params.multi_items() == [("catalog", "compact")]
    ensure(not request.query_params or compact, "invalid_query", 422)
    async with request.app.state.database.sessions() as db:
        book = Book(db, actor, await begin(db, workshop_id))
        book.compact = compact
        if index and (book.can("orders.read") or book.can("tasks.read")):
            for table in (Order, Task):
                if await db.scalar(
                    select(table.id).where(table.workshop_id == workshop_id).offset(36).limit(1)
                ):
                    book.indexed = True
                    book.indexes = request.app.state.production_indexes
                    break
        await book.load()
        from ..model_service import capability
        from .protocol_api import adapter_info

        data = await book.workbench()
        for channel in data.get("channels", []):
            adapter = adapter_info(request.app.state, book.channels[channel["stationId"]])
            if adapter:
                channel["adapter"] = adapter
        data["assistant"] = await capability(request, actor, db)
        return production_response(request, data, book.index_rows)


@router.post("/model-access/preview")
async def preview_access(
    request: Request, actor: Principal, workshop_id: str, data: AccessPreview
) -> PreviewResult:
    """Internal session only. No software credentials, downloads, or signed links are created."""
    actor.require("workshop.edit", workshop_id)
    check_admin(actor)
    ensure(not request.query_params, "invalid_query", 422)
    ensure(request.headers.get("X-MiniMOM-Scope"), "scope_required", 428)
    async with request.app.state.database.sessions() as db:
        revision = await begin(db, workshop_id)
        rows = await resolve_versions(db, workshop_id, data.clientId, data.query, viewer=actor)
        return PreviewResult(revision=revision, externalEnabled=False, models=rows)


class AuditPage(Input):
    revision: Annotated[int, Field(ge=0)]
    page: Annotated[int, Field(ge=1, le=10_000_000)]
    size: Annotated[int, Field(ge=1, le=100)]
    q: Annotated[str, Field(max_length=120, pattern=r"^[^\x00]*$")] = ""


@router.post("/audit/page")
async def audit_page(request: Request, actor: Principal, workshop_id: str, page: AuditPage) -> dict:
    # Same factory-wide access as the recent changes in the workspace. Never
    # return the command receipt, request identifier or idempotency fields.
    actor.require("audit.read", workshop_id)
    ensure(actor.stations is None, "access_denied", 403)
    ensure(not request.query_params, "invalid_query", 422)
    async with request.app.state.database.sessions() as db:
        revision = await begin(db, workshop_id)
        ensure(revision == page.revision, "revision_conflict")
        where = [Change.workshop_id == workshop_id]
        if term := page.q.strip().lower():
            text_value = Change.actor_name + " " + Change.description
            where.append(func.lower(text_value).contains(term, autoescape=True))
        total = await db.scalar(select(func.count()).select_from(Change).where(*where))
        number = min(page.page, max(1, (total + page.size - 1) // page.size))
        results = await db.execute(
            select(Change.revision, Change.recorded_at, Change.actor_name, Change.description)
            .where(*where)
            .order_by(Change.revision.desc())
            .offset((number - 1) * page.size)
            .limit(page.size)
        )
        return {
            "revision": revision,
            "total": total,
            "page": number,
            "size": page.size,
            "items": [
                {"revision": rev, "at": iso(at), "actor": name, "description": description}
                for rev, at, name, description in results
            ],
        }


class TaskPreviews(Input):
    revision: Annotated[int, Field(ge=0)]
    taskIds: Annotated[list[Id], Field(min_length=1, max_length=100)]


@router.post("/operations/task-previews")
async def task_previews(request: Request, actor: Principal, workshop_id: str, page: TaskPreviews) -> dict:
    """Fetch only this page's authorized thumbnails, outside the shared production index."""
    actor.require("tasks.read", workshop_id)
    ensure(not request.query_params and len(page.taskIds) == len(set(page.taskIds)), "invalid_query", 422)
    async with request.app.state.database.sessions() as db:
        revision = await begin(db, workshop_id)
        ensure(page.revision == revision, "revision_conflict")
        query = (
            select(Task, Version, Product.code)
            .select_from(Task)
            .join(Batch, Batch.id == Task.batch_id)
            .join(Version, Version.id == Batch.version_id)
            .join(Product, Product.id == Version.product_id)
            .join(Line, Line.id == Batch.line_id)
            .join(Order, Order.id == Line.order_id)
            .where(
                Task.id.in_(page.taskIds),
                Batch.withdrawn.is_(None),
                Order.cancel_reason.is_(None),
                Product.id == Line.product_id,
                *(table.workshop_id == workshop_id for table in (Task, Batch, Version, Product, Line, Order)),
            )
        )
        scope = actor.for_right("tasks.read")
        if scope.stations is not None:
            query = query.where(Task.station_id.in_(scope.stations))
        rows, pinned = {}, defaultdict(list)
        for task, version, code in await db.execute(query):
            local = scope.at_station(task.station_id)
            rows[task.id] = {"code": code} if "products.read" in local.grants else {}
            if may_read_task_files(local, task):
                for fid in task_files(version, task.operation_id, set()):
                    if local.can_view_file(fid):
                        pinned[fid].append((task.id, version.product_id, version.drawing))
        images = {}
        if pinned:
            # Follow the exact operation and drawing locked by the lot. The current
            # catalog cover can change after dispatch. Never load original file blobs.
            thumbs = await db.execute(
                select(FileRevision.id, FileRevision.product_id, FileRevision.version, FileRevision.thumbnail)
                .where(
                    FileRevision.workshop_id == workshop_id,
                    FileRevision.id.in_(tuple(pinned)),
                    FileRevision.kind == "image",
                    FileRevision.thumbnail.is_not(None),
                )
                .order_by(FileRevision.created_at.desc(), FileRevision.id.desc())
            )
            for fid, product_id, drawing, jpeg in thumbs:
                for tid, product, expected in pinned[fid]:
                    if product == product_id and expected == drawing and "image" not in rows[tid]:
                        rows[tid]["image"] = fid
                        images[fid] = jpeg
        return production_response(request, {"revision": revision, "tasks": rows, "images": images})


class ProductionPage(Input):
    revision: Annotated[int, Field(ge=0)]
    orderIds: Annotated[list[Id], Field(min_length=1, max_length=36)]


@router.post("/operations/page")
async def production_page(request: Request, actor: Principal, workshop_id: str, page: ProductionPage) -> dict:
    """One revision, at most one page of order IDs. Use the same projection as the workspace."""
    ensure(
        actor.workshop_id == workshop_id and actor.grants.intersection({"tasks.read", "orders.read"}),
        "access_denied",
        403,
    )
    ensure(not request.query_params and len(page.orderIds) == len(set(page.orderIds)), "invalid_query", 422)
    database = request.app.state.database
    from contextlib import nullcontext

    slots = (
        request.app.state.production_indexes.page_slots
        if database.engine.dialect.name == "sqlite"
        else nullcontext()
    )
    async with slots, database.sessions() as db:
        revision = await begin(db, workshop_id)
        ensure(page.revision == revision, "revision_conflict")
        book = Book(db, actor, revision)
        book.order_ids = page.orderIds
        book.compact = True
        await book.load()
        return production_response(request, {"revision": revision, **book.production()})


@router.get("/revision")
async def revision(request: Request, actor: Principal, workshop_id: str) -> dict:
    ensure(actor.workshop_id == workshop_id and actor.grants, "access_denied", 403)
    async with request.app.state.database.sessions() as db:
        return {"revision": await begin(db, workshop_id)}
