"""Scoped SQL product search for both the library and the order-line picker."""

import time
from collections import defaultdict
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import JSON, and_, case, false, func, literal, or_, select, text, true

from ..config import API
from ..identity.api import Principal
from ..identity.service import current
from .categories import Directory, read_tags
from .context import iso
from .fields import Id, Input, ensure, record
from .read import Book, begin
from .tables import FileRevision, Product, ProductMark, ProductTag, ProgramIssue, Station, Version

router = APIRouter(prefix=API + "/workshops/{workshop_id}/product-catalog", tags=["products"])
PENDING = ("submitted", "approved", "returned")
Text = Annotated[str, Field(max_length=120)]


class Search(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    q: Text = ""
    category: Id | None = None
    customer: Text = ""
    material: Text = ""
    tag: Text = ""
    operation: Text = ""
    prefer: Text = ""
    state: Literal["all", "active", "inactive", "pending", "submitted", "ready", "missing", "incomplete"] = (
        "all"
    )
    view: Literal["all", "recent", "favorite"] = "all"
    sort: Literal["code", "name", "customer"] = "code"
    page: int = Field(default=1, ge=1, le=10000000)
    size: int = Field(default=20, ge=1, le=100)
    mode: Literal["library", "order", "quick"] = "library"


def fold(column):
    return func.lower(func.replace(func.replace(column, "-", ""), " ", ""))


def contains(column, word):
    return fold(column).contains(word, autoescape=True)


class ProductQuery:
    def __init__(self, db, actor, directory, filters):
        self.db, self.actor, self.directory, self.f = db, actor, directory, filters
        self.shop = actor.workshop_id
        self.pg = db.get_bind().dialect.name == "postgresql"
        self.technical = "versions.read" in actor.grants
        self.mark = and_(ProductMark.product_id == Product.id, ProductMark.person_id == actor.person_id)
        self.steps = self.elements(Version.operations)
        self.station = self.attr(self.steps, "stationId")
        self.operation = self.attr(self.steps, "name")
        self.allowed = self.visible_versions() if self.technical else false()
        self.effective = self.applicable()

    def elements(self, values, strings=False):
        if self.pg:
            array = func.json_array_elements_text if strings else func.json_array_elements
        else:
            array = func.json_each
        return array(values).table_valued("value", joins_implicitly=True)

    def attr(self, elements, name):
        if self.pg:
            return elements.c.value.op("->>")(name)
        return func.json_extract(elements.c.value, "$." + name)

    def visible_versions(self):
        condition = Version.workshop_id == self.shop
        # A route spanning other areas is invisible even if one of its steps is local.
        if self.actor.stations is not None:
            outside = (
                select(1)
                .select_from(self.steps)
                .where(self.station.not_in(self.actor.for_right("versions.read").stations))
                .correlate(Version)
            )
            condition = and_(condition, ~outside.exists())
        return condition

    def applicable(self):
        # Keep in sync with Library.effective. Old routes stay searchable.
        inactive = select(Station.id).where(Station.workshop_id == self.shop, ~Station.active)
        retired_step = (
            select(1).select_from(self.steps).where(self.station.in_(inactive)).correlate(Version).exists()
        )
        ids = self.elements(Version.file_ids, strings=True)
        attached = (
            select(1)
            .select_from(ids)
            .join(FileRevision, FileRevision.id == ids.c.value)
            .where(
                FileRevision.workshop_id == self.shop,
                FileRevision.product_id == Product.id,
                FileRevision.kind == "drawing",
                FileRevision.version == Product.current_drawing,
            )
            .correlate(Version, Product)
        )
        return and_(
            Version.state == "published",
            Product.active,
            ~retired_step,
            or_(
                Product.current_drawing.is_(None),
                and_(Version.drawing == Product.current_drawing, attached.exists()),
            ),
        )

    def has_route(self, condition):
        return (
            select(Version.id)
            .where(self.allowed, Version.product_id == Product.id, condition)
            .correlate(Product)
            .exists()
        )

    def predicates(self):
        f = self.f
        where = [Product.workshop_id == self.shop]
        # Share the caller's exact file scope across all terms without allocating
        # one database parameter per file per term on large libraries.
        documents = None
        if (f.q or f.state == "incomplete") and "documents.read" in self.actor.grants:
            ids = self.elements(literal(list(self.actor.files), JSON), strings=True)
            documents = (
                select(FileRevision.product_id, FileRevision.kind, FileRevision.name)
                .where(
                    FileRevision.workshop_id == self.shop,
                    FileRevision.product_id.is_not(None),
                    FileRevision.id.in_(select(ids.c.value)),
                )
                .cte("visible_documents")
            )
        if f.mode == "order":
            where.append(Product.active)
        if f.view == "favorite":
            where.append(ProductMark.favorite.is_(True))
        elif f.view == "recent":
            where.append(ProductMark.opened_at.is_not(None))
        if f.material:
            where.append(Product.material == f.material)
        if f.tag:
            where.append(Product.id.in_(select(ProductTag.product_id).where(ProductTag.name == f.tag)))
        if f.operation or f.state in ("ready", "missing", "pending", "submitted"):
            ensure(self.technical, "access_denied", 403)
        if f.operation:
            step = select(1).select_from(self.steps).where(self.operation == f.operation).correlate(Version)
            where.append(self.has_route(step.exists()))
        if f.state == "active":
            where.append(Product.active)
        elif f.state == "inactive":
            where.append(~Product.active)
        elif f.state in ("pending", "submitted"):
            where.append(
                self.has_route(
                    Version.state.in_(PENDING) if f.state == "pending" else Version.state == "submitted"
                )
            )
        elif f.state == "incomplete":
            ensure(documents is not None, "access_denied", 403)
            drawings = select(documents.c.product_id).where(documents.c.kind == "drawing")
            where.append(or_(Product.category_id.is_(None), Product.id.not_in(drawings)))
        elif f.state in ("ready", "missing"):
            ready = self.has_route(self.effective)
            where.extend([Product.active, ready if f.state == "ready" else ~ready])
        words = f.q.lower().replace("-", "").split()
        ensure(len(words) <= 12, "invalid_query", 422)
        for word in dict.fromkeys(words):
            labels = set()
            for node in self.directory.nodes.values():
                if word in node.name.lower().replace("-", "").replace(" ", ""):
                    labels.update(self.directory.branch(node.id))
            matched = [
                contains(col, word)
                for col in (
                    Product.name,
                    Product.code,
                    Product.customer,
                    Product.drawing_no,
                    Product.part_no,
                    Product.material,
                    Product.category,
                )
            ]
            matched.append(
                Product.id.in_(select(ProductTag.product_id).where(contains(ProductTag.name, word)))
            )
            if labels:
                matched.append(Product.category_id.in_(labels))
            if documents is not None and self.actor.files:
                matched.append(
                    Product.id.in_(select(documents.c.product_id).where(contains(documents.c.name, word)))
                )
            where.append(or_(*matched))
        return where

    async def facets(self, base, category, customer):
        def grouped(key, *filters):
            return self.statement(key, func.count()).where(*base, *filters).group_by(key)

        material_query = select(Product.material).where(Product.workshop_id == self.shop)
        if self.f.mode == "order":
            materials = await self.db.scalars(
                material_query.where(Product.active).distinct().order_by(Product.material)
            )
            return dict(materials=list(materials))

        counts = defaultdict(int)
        for key, count in await self.db.execute(grouped(Product.category_id, customer)):
            counts["all"] += count
            for parent in self.directory.path(key) or ["unclassified"]:
                counts[parent] += count
        customers = dict((await self.db.execute(grouped(Product.customer, category))).all())
        materials = list(await self.db.scalars(material_query.distinct().order_by(Product.material)))
        labels = list(
            await self.db.scalars(
                select(ProductTag.name)
                .join(Product)
                .where(Product.workshop_id == self.shop)
                .distinct()
                .order_by(ProductTag.name)
            )
        )
        customer_list = list(
            await self.db.scalars(
                select(Product.customer)
                .where(Product.workshop_id == self.shop)
                .distinct()
                .order_by(Product.customer)
            )
        )
        operations = []
        totals = {}
        if self.technical and self.f.mode == "library":
            operations = list(
                await self.db.scalars(
                    select(self.operation)
                    .select_from(Version, self.steps)
                    .where(self.allowed)
                    .distinct()
                    .order_by(self.operation)
                )
            )
            total, pending = (
                await self.db.execute(
                    select(func.count(), func.count().filter(Version.state.in_(PENDING)))
                    .select_from(Version)
                    .where(self.allowed)
                )
            ).one()
            totals = {"versionCount": total, "pendingCount": pending}
        return dict(
            categories=dict(counts),
            materials=materials,
            tags=labels,
            operations=operations,
            customers=[{"name": name, "count": customers.get(name, 0)} for name in customer_list],
            **totals,
        )

    def statement(self, *columns):
        return select(*columns).select_from(Product).outerjoin(ProductMark, self.mark)

    async def results(self, revision):
        f = self.f
        base = self.predicates()
        category = true()
        if f.category == "unclassified":
            category = Product.category_id.is_(None)
        elif f.category:
            category = Product.category_id.in_(list(self.directory.branch(f.category)))
        customer = Product.customer == f.customer if f.customer else true()
        filters = [*base, category, customer]
        total = await self.db.scalar(self.statement(func.count()).where(*filters))
        page = min(f.page, max(1, (total + f.size - 1) // f.size))
        sort = []
        if f.prefer:
            sort.append(case((Product.customer == f.prefer, 0), else_=1))
        if f.q:
            term = f.q.lower().replace("-", "").replace(" ", "")
            sort.append(
                case(
                    (or_(*(fold(c) == term for c in (Product.code, Product.drawing_no, Product.part_no))), 0),
                    else_=1,
                )
            )
        if f.view == "recent":
            sort.append(ProductMark.opened_at.desc())
        if f.sort != "code":
            sort.append(Product.name if f.sort == "name" else Product.customer)
        rows = (
            await self.db.execute(
                self.statement(Product, ProductMark.favorite)
                .where(*filters)
                .order_by(*sort, Product.code, Product.id)
                .offset((page - 1) * f.size)
                .limit(f.size)
            )
        ).all()
        ids = [p.id for p, _ in rows]
        tags = await read_tags(self.db, ids)
        images = await covers(self.db, self.actor, ids) if ids and f.mode != "quick" else {}
        versions = defaultdict(list)
        if self.technical and ids and f.mode != "quick":
            result = await self.db.execute(
                select(Version.product_id, Version.version, Version.drawing, Version.state, self.effective)
                .select_from(Version)
                .join(Product, Product.id == Version.product_id)
                .where(self.allowed, Version.product_id.in_(ids))
                .order_by(Version.published_at.desc().nulls_last(), Version.version.desc())
            )
            for pid, name, drawing, state, effective in result:
                versions[pid].append(dict(version=name, drawing=drawing, state=state, effective=effective))
        items = [
            dict(
                id=p.id,
                code=p.code,
                name=p.name,
                customer=p.customer,
                drawingNo=p.drawing_no,
                partNo=p.part_no,
                material=p.material,
                categoryId=p.category_id,
                category=p.category,
                currentDrawing=p.current_drawing,
                active=p.active,
                tags=tags[p.id],
                **({"cover": images[p.id]} if p.id in images else {}),
                favorite=bool(favorite),
                versions=versions[p.id],
            )
            for p, favorite in rows
        ]
        result = dict(revision=revision, items=items, page=page, size=f.size, total=total)
        if f.mode != "quick":
            result["facets"] = await self.facets(base, category, customer)
        return result


async def covers(db, actor, product_ids):
    if not {"documents.read", "engineering.read"} <= actor.grants:
        return {}
    # Fetch only reduced images from this page and from the effective drawing revision.
    result = await db.execute(
        select(FileRevision.product_id, FileRevision.id, FileRevision.thumbnail)
        .join(Product, Product.id == FileRevision.product_id)
        .where(
            FileRevision.workshop_id == actor.workshop_id,
            Product.workshop_id == actor.workshop_id,
            FileRevision.product_id.in_(product_ids),
            FileRevision.kind == "image",
            FileRevision.thumbnail.is_not(None),
            or_(Product.current_drawing.is_(None), FileRevision.version == Product.current_drawing),
        )
        .order_by(FileRevision.created_at.desc(), FileRevision.id.desc())
    )
    images = {}
    scope = actor.for_right("engineering.read")
    for product_id, fid, thumb in result:
        if (
            product_id not in images
            and scope.can_view_file(fid)
            and actor.for_right("documents.read").can_view_file(fid)
        ):
            images[product_id] = {"id": fid, "jpeg": thumb}
    return images


@router.get("")
async def browse(request: Request, actor: Principal, workshop_id: str, filters: Annotated[Search, Query()]):
    actor.require("products.read", workshop_id)
    ensure(len(request.query_params.multi_items()) == len(request.query_params), "invalid_query", 422)
    async with request.app.state.database.sessions() as db:
        revision = await begin(db, workshop_id)
        directory = await Directory.load(db, workshop_id)
        return await ProductQuery(db, actor.for_right("products.read"), directory, filters).results(revision)


async def relatives(db, shop, product):
    """Traverse only the connected family. UNION also terminates for damaged legacy data."""
    start = select(Product.id, Product.derived_from).where(Product.workshop_id == shop, Product.id == product)
    ancestors = start.cte("ancestors", recursive=True)
    ancestors = ancestors.union(
        select(Product.id, Product.derived_from)
        .join(ancestors, Product.id == ancestors.c.derived_from)
        .where(Product.workshop_id == shop)
    )
    family = select(ancestors.c.id).cte("family", recursive=True)
    family = family.union(
        select(Product.id)
        .join(family, Product.derived_from == family.c.id)
        .where(Product.workshop_id == shop)
    )
    return [
        dict(
            id=p.id,
            code=p.code,
            name=p.name,
            derivedFrom=p.derived_from,
            customer=p.customer,
            active=p.active,
        )
        for p in await db.scalars(
            select(Product)
            .join(family, Product.id == family.c.id)
            .where(Product.workshop_id == shop)
            .order_by(Product.code)
        )
    ]


async def product_issues(book, product_id):
    """Read-only evidence for authorized technical assignments, never NC return contents."""
    actor = book.actor
    if not {"orders.detail", "programs.issue", "tasks.read", "versions.read"} <= actor.grants:
        return []
    records = await book.db.scalars(
        select(ProgramIssue)
        .join(Version, Version.id == ProgramIssue.version_id)
        .where(
            ProgramIssue.workshop_id == book.shop,
            Version.workshop_id == book.shop,
            Version.product_id == product_id,
        )
        .order_by(ProgramIssue.created_at.desc(), ProgramIssue.id)
    )
    rows = []
    for issue in records:
        if issue.version_id not in book.allowed_versions or not actor.can_view_station(issue.station_id):
            continue
        scope = actor.at_station(issue.station_id)
        if not {"programs.issue", "orders.detail", "tasks.read", "engineering.read"} <= scope.grants:
            continue
        if not scope.can_view_file(issue.file_id) or not book.can_read_original(issue.file_id):
            continue
        rows.append(
            {
                "taskId": issue.task_id,
                "fileId": issue.file_id,
                "operationId": issue.operation_id,
                "versionId": issue.version_id,
                "stationId": issue.station_id,
                "machine": issue.target["machine"],
                "state": issue.state,
                "createdAt": iso(issue.created_at),
                "expiresAt": iso(issue.expires_at),
            }
        )
    return rows


@router.get("/{product_id}")
async def detail(request: Request, actor: Principal, workshop_id: str, product_id: Id):
    actor.require("products.read", workshop_id)
    ensure(not request.query_params, "invalid_query", 422)
    async with request.app.state.database.sessions() as db:
        actor = actor.for_right("products.read")
        book = Book(db, actor, await begin(db, workshop_id))
        item = await record(db, Product, workshop_id, product_id)
        book.stations = {s.id: s for s in await book.rows(Station) if actor.can_view_station(s.id)}
        await book.load_products(
            [item.id, item.derived_from] if item.derived_from else [item.id], detail=True
        )
        await book.directory_data()
        mark = await db.get(ProductMark, (item.id, actor.person_id))
        data = book.product_data()
        images = await covers(db, actor, [item.id])
        for row in data["products"]:
            if row["id"] == item.id:
                row["programIssues"] = await product_issues(book, item.id)
            for doc in row["files"]:
                doc["registered"] = iso(book.files[doc["id"]].created_at)
            if row["id"] in images:
                row["cover"] = images[row["id"]]
        return dict(
            revision=book.revision,
            family=await relatives(db, workshop_id, product_id),
            favorite=bool(mark and mark.favorite),
            **data,
        )


class Preference(Input):
    action: Literal["favorite", "unfavorite", "open"]


@router.post("/{product_id}/mark")
async def mark(request: Request, actor: Principal, workshop_id: str, product_id: Id, change: Preference):
    actor.require("products.read", workshop_id)
    ensure(request.headers.get("X-MiniMOM-Scope"), "scope_required", 428)
    ensure(not request.query_params, "invalid_query", 422)
    state = request.app.state
    async with state.database.transaction() as db:
        if db.get_bind().dialect.name == "sqlite":
            await db.execute(text("BEGIN IMMEDIATE"))
        item = await db.scalar(
            select(Product)
            .where(Product.id == product_id, Product.workshop_id == workshop_id)
            .with_for_update()
        )
        ensure(item, "not_found", 404)
        ensure(
            await current(db, request.cookies.get(state.settings.cookie, "")) == actor, "scope_changed", 403
        )
        pref = await db.get(ProductMark, (product_id, actor.person_id))
        if not pref:
            pref = ProductMark(product_id=product_id, person_id=actor.person_id, favorite=False)
            db.add(pref)
        if change.action == "open":
            pref.opened_at = time.time_ns() // 1000
        else:
            pref.favorite = change.action == "favorite"
        return {"favorite": pref.favorite}
