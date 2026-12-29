"""Project only authorized technical evidence. No document bytes enter JSON responses."""

from sqlalchemy import or_, select

from .categories import Directory, read_tags
from .context import iso
from .documents import common_ids, task_files
from .equipment import station_point
from .fields import ensure
from .fulfillment import grouped
from .tables import (
    Asset,
    Calibration,
    DrawingReceipt,
    FileRevision,
    Line,
    Manifest,
    OrderDraft,
    Product,
    Resource,
    ResourceModel,
    StockMove,
    Usage,
    Version,
)


class Library:
    def can_read_original(self, fid):
        # Task previews held as an operator in another area are not engineering originals.
        actor = self.actor
        return actor.can_view_file(fid) and (
            not actor.parts
            or any("engineering.read" in a.grants and a.can_view_file(fid) for a in actor.parts)
        )

    async def workspace_products(self):
        """IDs required outside the product browser (orders, drafts, incoming drawings and setups)."""
        shop = self.shop
        if getattr(self, "order_ids", None) is not None:
            return set(
                await self.db.scalars(
                    select(Line.product_id).where(Line.workshop_id == shop, Line.order_id.in_(self.order_ids))
                )
            )
        needs = [
            select(Line.product_id).where(Line.workshop_id == shop),
            select(Version.product_id)
            .join(Manifest, Manifest.version_id == Version.id)
            .where(Version.workshop_id == shop, Manifest.workshop_id == shop),
        ]
        if self.can("engineering.read") and self.can("documents.read"):
            needs.append(
                select(Product.id)
                .join(
                    DrawingReceipt,
                    (Product.customer == DrawingReceipt.customer)
                    & (Product.drawing_no == DrawingReceipt.drawing_no)
                    & (Product.workshop_id == DrawingReceipt.workshop_id),
                )
                .where(Product.workshop_id == shop, DrawingReceipt.state.in_(("pending", "conflict")))
            )
        ids = set(await self.db.scalars(needs[0].union(*needs[1:])))
        if self.can("orders.plan") and self.actor.stations is None:
            drafts = await self.db.scalars(
                select(OrderDraft.payload).where(
                    OrderDraft.workshop_id == shop, OrderDraft.author_id == self.actor.person_id
                )
            )
            ids.update(
                line["productId"]
                for draft in drafts
                for line in draft.get("items", [])
                if line.get("productId")
            )
        return ids

    async def load_products(self, only=None, *, detail=False):
        async def related(table, column):
            query = select(table).where(table.workshop_id == self.shop)
            if only is not None:
                where = column.in_(only)
                if table is FileRevision and not detail:
                    where = or_(
                        where,
                        column.is_(None),
                        FileRevision.id.in_(
                            select(DrawingReceipt.file_id).where(DrawingReceipt.workshop_id == self.shop)
                        ),
                    )
                query = query.where(where)
            return list(await self.db.scalars(query.order_by(table.id)))

        products = await related(Product, Product.id)
        versions = await related(Version, Version.product_id)
        self.products = {p.id: p for p in sorted(products, key=lambda p: p.code)}
        self.versions = {v.id: v for v in sorted(versions, key=lambda v: v.version)}
        self.allowed_versions = {
            k: v
            for k, v in self.versions.items()
            if all(
                step["stationId"] in self.stations
                and (not self.actor.parts or self.actor.permits(step["stationId"], "versions.read"))
                for step in v.operations
            )
        }
        self.routes = grouped(self.allowed_versions.values(), "product_id")
        self.files = {f.id: f for f in await related(FileRevision, FileRevision.product_id)}
        self.prepared = {v.product_id for v in self.allowed_versions.values() if self.effective(v)}
        self.program_ids = {fid for fid, f in self.files.items() if f.kind == "program"}
        self.originals = grouped(self.files.values(), "product_id")

    async def load_library(self):
        only = await self.workspace_products() if self.compact else None
        await self.load_products(only)
        if getattr(self, "order_ids", None) is not None:
            usage = await self.rows(Usage) if self.can("snapshots.read") else []
            self.uses = grouped(sorted(usage, key=lambda u: u.started_at), "task_id")
            self.used_specs = (
                dict(
                    (
                        await self.db.execute(
                            select(Asset.id, Asset.resource_id).where(
                                Asset.workshop_id == self.shop, Asset.id.in_({u.asset_id for u in usage})
                            )
                        )
                    ).all()
                )
                if usage
                else {}
            )
            return
        self.receipts = await self.rows(DrawingReceipt) if self.can("engineering.read") else []
        self.manifests = {m.id: m for m in await self.rows(Manifest) if m.version_id in self.allowed_versions}
        self.resources = {r.id: r for r in sorted(await self.rows(Resource), key=lambda r: r.code)}
        all_assets = sorted(await self.rows(Asset), key=lambda a: a.code)
        self.assets = {a.id: a for a in all_assets if self.actor.can_view_asset(a.area_id, a.station_id)}
        self.by_spec = grouped(self.assets.values(), "resource_id")
        assigned = {a.resource_id for a in all_assets}
        self.resources = {k: r for k, r in self.resources.items() if self.by_spec[k] or k not in assigned}
        model_specs = set(self.resources)
        if self.actor.parts and self.can("models.read"):
            reader = self.actor.for_right("models.read")
            model_specs = (model_specs - assigned) | {
                a.resource_id for a in self.assets.values() if reader.can_view_asset(a.area_id, a.station_id)
            }
        self.models = {
            m.id: m
            for m in await self.rows(ResourceModel)
            if m.resource_id in model_specs and self.can("models.read")
        }
        self.model_list = grouped(self.models.values(), "resource_id")
        self.certificates = grouped(
            sorted(await self.rows(Calibration), key=lambda c: -c.recorded_at), "asset_id"
        )
        usage = await self.rows(Usage)
        self.stock_moves = grouped([], "asset_id")
        if self.can("assets.edit") and self.assets:
            from sqlalchemy import func

            numbered = (
                select(
                    StockMove.id,
                    func.row_number()
                    .over(partition_by=StockMove.asset_id, order_by=StockMove.revision.desc())
                    .label("rn"),
                )
                .where(StockMove.workshop_id == self.shop)
                .subquery()
            )
            entries = await self.db.scalars(
                select(StockMove)
                .join(numbered, numbered.c.id == StockMove.id)
                .where(numbered.c.rn <= 10)
                .order_by(StockMove.revision.desc())
            )
            self.stock_moves = grouped((m for m in entries if m.asset_id in self.assets), "asset_id")
        self.busy = {u.asset_id for u in usage if not u.ended_at}
        self.uses = grouped(sorted(usage, key=lambda u: u.started_at), "task_id")
        self.used_specs = {a.id: a.resource_id for a in all_assets}

    def effective(self, v):
        product = self.products[v.product_id]
        if not product.active or v.state != "published":
            return False
        # A historical batch keeps its published package after a station retires.
        # Do not suggest that route for a new dispatch (validate_route rejects it).
        if any(not self.stations[step["stationId"]].active for step in v.operations):
            return False
        return not product.current_drawing or (
            product.current_drawing == v.drawing
            and any(
                self.files[fid].kind == "drawing" and self.files[fid].version == v.drawing
                for fid in v.file_ids
            )
        )

    @staticmethod
    def file_info(doc):
        return {
            "id": doc.id,
            "name": doc.name,
            "version": doc.version,
            "size": doc.size,
            "kind": doc.kind,
            "sha256": doc.sha256,
        }

    def revision_info(self, fid):
        doc = self.files[fid]
        item = {
            "id": doc.id,
            "kind": doc.kind,
            "version": doc.version,
            "permitted": self.can_read_original(doc.id),
        }
        if item["permitted"]:
            item.update(fileId=doc.id, name=doc.name, size=doc.size, sha256=doc.sha256)
        return item

    def product(self, p):
        return {
            "id": p.id,
            "name": p.name,
            "code": p.code,
            "material": p.material,
            "versions": [{"id": v.id, "version": v.version, "state": v.state} for v in self.routes[p.id]],
        }

    def version(self, v):
        return {
            "id": v.id,
            "version": v.version,
            "state": v.state,
            "productId": v.product_id,
            "productName": self.products[v.product_id].name,
            "operations": [
                {
                    "id": s["id"],
                    "name": s["name"],
                    "stationId": s["stationId"],
                    "stationCode": self.stations[s["stationId"]].code,
                }
                for s in v.operations
            ],
            "files": [
                {"id": fid, "name": self.files[fid].name, "version": self.files[fid].version}
                for fid in v.file_ids
                if self.can_read_original(fid)
            ],
        }

    @staticmethod
    def package_info(v):
        return {
            "id": v.package_id,
            "code": v.version,
            "drawing": v.drawing,
            "route": v.version,
            "state": "disabled" if v.state == "archived" else "published",
        }

    def evidence(self, p):
        return {
            "id": p.id,
            "relations": [
                {"id": p.id, "customer": p.customer, "drawingNo": p.drawing_no, "partNo": p.part_no or p.code}
            ],
            "packages": [
                self.package_info(v) for v in self.routes[p.id] if v.package_id and self.can("packages.read")
            ],
            "revisions": [self.revision_info(doc.id) for doc in self.originals[p.id]],
        }

    def package(self, v):
        return {
            **self.package_info(v),
            "productId": v.product_id,
            "publishedAt": iso(v.published_at),
            "scope": "按生产批次锁定",
            "revisions": [self.revision_info(fid) for fid in v.file_ids],
            "batches": self.package_batches[v.package_id] if self.can("orders.detail") else [],
        }

    def setups(self, v, oid):
        step = next((s for s in v.operations if s["id"] == oid), None)
        ensure(step, "not_found", 404)
        return {
            "id": oid,
            "processVersionId": v.id,
            "stationId": step["stationId"],
            "setups": [
                {
                    "id": m.setup_id,
                    "name": step["name"],
                    "version": v.version,
                    "validation": m.payload["validation"],
                    {
                        "cam": "camTarget",
                        "nc-simulation": "simulationTarget",
                        "engineering": "engineeringTarget",
                    }[m.payload["purpose"]]: m.payload["target"],
                    "reason": m.payload["reason"],
                }
                for m in self.manifests.values()
                if m.payload["operationId"] == oid
            ],
        }

    def manifest(self, m):
        v = self.allowed_versions[m.version_id]
        selected = task_files(v, m.payload["operationId"], self.program_ids)
        return {**m.payload, "revisions": [self.revision_info(fid) for fid in selected]}

    def asset_state(self, a):
        if not a.active or not self.resources[a.resource_id].active:
            return "disabled"
        if self.resources[a.resource_id].kind == "gauge" and (
            not a.valid_until or a.valid_until < self.actor.business_date
        ):
            return "unconfirmed"
        if (
            a.id in self.busy
            and self.resources[a.resource_id].kind != "material"
            and not self.resources[a.resource_id].consumable
        ):
            return "inUse"
        return "available" if a.balance else "disabled"

    @staticmethod
    def model_ref(m):
        return {
            "id": m.id,
            "version": m.version,
            "purpose": m.purpose,
            "target": m.target,
            "validation": m.validation,
        }

    def model(self, m):
        return {
            **self.model_ref(m),
            "resourceId": m.resource_id,
            "unit": m.unit,
            "license": m.license,
            "source": m.source,
            "sha256": self.files[m.file_id].sha256,
        }

    def appearance_info(self, rid, aid=None):
        records = self.appearances.get((rid, aid), ())
        return {
            "appearanceId": records[0].model_id if records else None,
            "appearanceHistory": [
                dict(modelId=rev.model_id, revision=rev.revision, actor=rev.actor, at=iso(rev.recorded_at))
                for rev in records[:10]
            ],
        }

    def spec(self, r, live=False):
        assets = []
        for a in self.by_spec[r.id]:
            state = self.asset_state(a)
            item = {
                "id": a.id,
                "code": a.code,
                "stationId": a.station_id,
                "source": a.source,
                "state": state,
                "available": a.balance if state == "available" else 0,
            }
            if live:
                installed = r.kind == "machine" and a.active and a.station_id
                station = self.stations.get(a.station_id) if installed else None
                previous = a.previous_storage
                if (
                    installed
                    and previous
                    and self.can("assets.edit")
                    and self.actor.for_right("assets.edit").can_view_asset(previous["areaId"], None)
                ):
                    item["previousStorage"] = previous
                item.update(
                    areaId=a.area_id,
                    **self.appearance_info(r.id, a.id),
                    active=a.active,
                    location=station_point(station) if station else "" if installed else a.location,
                    balance=a.balance,
                    moves=[
                        {
                            "kind": m.action,
                            "quantity": m.delta,
                            "balance": m.balance,
                            "actor": m.actor,
                            "note": m.note,
                            "at": iso(m.recorded_at),
                        }
                        for m in self.stock_moves[a.id]
                        if self.actor.for_right("assets.edit").can_view_asset(a.area_id, a.station_id)
                    ],
                    validUntil=a.valid_until,
                    calibrations=[
                        {
                            "certificate": c.certificate,
                            "validUntil": c.valid_until,
                            "actor": self.people[c.inspector],
                            "at": iso(c.recorded_at),
                        }
                        for c in self.certificates[a.id]
                    ],
                )
            assets.append(item)
        data = {
            "id": r.id,
            "code": r.code,
            "name": r.name,
            "type": r.kind,
            "unit": r.unit,
            "assets": assets,
            "models": [self.model_ref(m) for m in self.model_list[r.id]],
        }
        if live:
            if r.kind == "machine":
                data["stationType"] = r.station_kind
                data["equipmentTypeId"] = r.equipment_type_id or r.station_kind
                data["legacyType"] = not r.equipment_type_id
            data.update(
                specification=r.specification,
                brand=r.brand or "",
                **self.appearance_info(r.id),
                consumable=r.consumable,
                active=r.active,
                models=[
                    {
                        **self.model(m),
                        "preferred": m.preferred,
                        "notes": m.notes,
                        "size": self.files[m.file_id].size,
                        "registered": iso(self.files[m.file_id].created_at),
                        "author": self.people.get(self.files[m.file_id].created_by),
                        "fileId": m.file_id if self.can_read_original(m.file_id) else None,
                        "fileName": self.files[m.file_id].name if self.can_read_original(m.file_id) else None,
                    }
                    for m in self.model_list[r.id]
                ],
            )
        return data

    def usage(self, tid):
        task, batch, _ = self.details[tid]
        return {
            "id": task.id,
            "batchId": task.batch_id,
            "stationId": task.station_id,
            "operationId": task.operation_id,
            "packageId": self.versions[batch.version_id].package_id
            if self.actor.permits(task.station_id, "packages.read")
            else None,
            "requirements": [{k: r[k] for k in ("id", "resourceId", "code")} for r in task.requirements],
            "uses": [
                {
                    "id": u.id,
                    "assetCode": u.asset_code,
                    "resourceId": self.used_specs[u.asset_id],
                    "source": u.source,
                    "quantity": u.quantity - u.returned,
                    **(
                        {"returned": u.returned, "issued": u.quantity}
                        if getattr(self, "history", False)
                        else {}
                    ),
                    "unit": u.unit,
                    "reason": u.reason,
                    "startedAt": iso(u.started_at),
                    "endedAt": iso(u.ended_at) if u.ended_at else None,
                }
                for u in self.uses[tid]
            ],
        }

    async def directory_data(self):
        if self.can("products.read"):
            self.directory = await Directory.load(self.db, self.shop)
            self.tags = await read_tags(self.db, list(self.products))

    def library_data(self):
        data = {}
        if self.can("engineering.read") and self.can("documents.read"):
            data["receipts"] = [
                {
                    "id": r.id,
                    "customer": r.customer,
                    "drawingNo": r.drawing_no,
                    "state": r.state,
                    "events": r.events,
                    "file": self.file_info(self.files[r.file_id]),
                }
                for r in sorted(self.receipts, key=lambda r: self.files[r.file_id].created_at, reverse=True)
                if self.can_read_original(r.file_id)
            ]
        data.update(self.product_data())
        if self.can("manifests.read"):
            data["manifests"] = [self.manifest(m) for m in self.manifests.values()]
        if self.can("resources.read"):
            data["resources"] = [self.spec(r, True) for r in self.resources.values()]
        return data

    def product_data(self):
        data = {}
        if self.can("products.read"):
            data["productCategories"] = self.directory.items()
            data["products"] = [
                {
                    **self.product(p),
                    "customer": p.customer,
                    "category": p.category,
                    "categoryId": p.category_id,
                    "tags": self.tags[p.id],
                    "drawingNo": p.drawing_no,
                    "partNo": p.part_no,
                    "derivedFrom": p.derived_from,
                    "currentDrawing": p.current_drawing,
                    "active": p.active,
                    "files": [
                        self.file_info(f) for f in self.originals[p.id] if self.can_read_original(f.id)
                    ],
                }
                for p in self.products.values()
            ]
        if self.can("versions.read"):
            data["versions"] = [
                {
                    **self.version(v),
                    "operations": [
                        {
                            **step,
                            "fileIds": [
                                fid for fid in step.get("fileIds", []) if self.can_read_original(fid)
                            ],
                        }
                        for step in v.operations
                    ],
                    "commonFileIds": [fid for fid in common_ids(v) if self.can_read_original(fid)],
                    "legacyPrograms": any(
                        fid in self.program_ids for fid in common_ids(v) if self.can_read_original(fid)
                    ),
                    "restrictedFiles": any(not self.can_read_original(fid) for fid in v.file_ids),
                    "drawing": v.drawing,
                    "effective": self.effective(v),
                    "requiresSign": v.requires_sign,
                    "inspection": v.inspection,
                    "decisions": v.decisions,
                    "packageId": v.package_id,
                    "publishedAt": iso(v.published_at) if v.published_at else None,
                }
                for v in self.allowed_versions.values()
            ]
        return data
