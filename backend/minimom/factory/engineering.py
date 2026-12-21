"""Editing, approval and publication of revision-bound machining routes."""

import hashlib
import json
from typing import Annotated, Literal

from pydantic import Field
from sqlalchemy import select

from ..identity.tables import key, now
from .categories import Tags, resolve_category, save_tags
from .context import Action, Job, iso
from .documents import check_documents, task_files
from .fields import Code, Count, Id, Input, Name, Note, ensure
from .files import MAX_FILE, Original, ProductFileKind, UploadFile
from .quality import InspectionPlan, check_review
from .tables import Asset, FileRevision, Manifest, Product, Resource, ResourceModel, Version


class SaveProduct(Action):
    right = "products.edit"
    kind: Literal["product.save"]
    id: Id | None = None
    code: Code
    name: Name
    category: Name | None = None
    categoryId: Id | None = None
    tags: Tags | None = None
    material: Name
    drawingNo: Name
    partNo: Name | None = None
    derivedFrom: Id | None = None
    customer: Name
    active: bool = True

    async def execute(self, job: Job):
        product = await job.get(Product, self.id) if self.id else Product(workshop_id=job.shop)
        if self.derivedFrom:
            ensure(not self.id, "invalid_state")
            product.derived_from = (await job.get(Product, self.derivedFrom)).id
        if "partNo" in self.model_fields_set:
            product.part_no = self.partNo
        if self.id and (product.customer, product.drawing_no) != (self.customer, self.drawingNo):
            ensure(
                not await job.db.scalar(select(FileRevision.id).where(FileRevision.product_id == product.id))
                and not await job.db.scalar(select(Version.id).where(Version.product_id == product.id)),
                "product_identity_locked",
            )
        product.code = self.code
        product.name = self.name
        legacy_tag = await resolve_category(job, product, self)
        product.material = self.material
        product.drawing_no = self.drawingNo
        product.customer = self.customer
        product.active = self.active
        await job.put(product)
        await save_tags(job, product, self.tags, legacy_tag)
        return product.id, f"产品 {product.code} · {product.name}"


class Requirement(Input):
    resourceId: Id
    quantity: Count = 1
    perPiece: bool = False


class Operation(Input):
    code: Code | None = None
    reuseNote: Note = ""
    name: Name
    stationId: Id
    requirements: Annotated[list[Requirement], Field(max_length=30)] = []
    fileIds: Annotated[list[Id], Field(max_length=80)] = []
    requiredTypes: Annotated[list[ProductFileKind], Field(max_length=8)] = []


async def validate_route(job: Job, operations: list[dict]):
    for step in operations:
        await job.station(step["stationId"])
        for req in step["requirements"]:
            spec = await job.get(Resource, req["resourceId"])
            ensure(spec.active, "resource_disabled")


def decision(job: Job, action: str, note: str):
    return {
        "action": action,
        "actor": job.actor.name,
        "personId": job.actor.person_id,
        "note": note,
        "at": iso(now()),
    }


class SaveVersion(Action):
    right = "products.edit"
    kind: Literal["version.save"]
    id: Id | None = None
    productId: Id
    version: Code
    drawing: Name
    requiresSign: bool = False
    inspection: InspectionPlan | None = None
    note: Note = ""
    operations: Annotated[list[Operation], Field(min_length=1, max_length=50)]
    fileIds: Annotated[list[Id], Field(max_length=80)] = []

    async def execute(self, job: Job):
        return await self.save_draft(job)

    async def save_draft(self, job: Job, uploaded: frozenset[str] = frozenset()):
        product = await job.get(Product, self.productId)
        ensure(product.active, "product_disabled")
        if self.id:
            version = await job.get(Version, self.id)
            ensure(
                version.product_id == product.id and version.state in ("draft", "returned"), "version_locked"
            )
            for step in version.operations:
                job.check_station(step["stationId"])
            ensure(all(job.actor.can_view_file(fid) for fid in version.file_ids), "file_denied", 403)
        else:
            version = Version(workshop_id=job.shop, product_id=product.id, decisions=[])
        ensure(len(set(self.fileIds)) == len(self.fileIds), "duplicate_file", 422)
        selected = list(self.fileIds)
        for step in self.operations:
            ensure(
                len(step.fileIds) == len(set(step.fileIds))
                and not set(step.fileIds).intersection(self.fileIds),
                "duplicate_file",
                422,
            )
            selected.extend(step.fileIds)
        selected = list(dict.fromkeys(selected))
        ensure(len(selected) <= 80, "too_many_files", 422)
        for fid in selected:
            doc = await job.get(FileRevision, fid)
            ensure(
                doc.product_id == product.id and (fid in uploaded or job.actor.can_view_file(fid)),
                "file_denied",
                403,
            )
            ensure(doc.kind != "program" or fid not in self.fileIds, "program_scope")
        route = []
        codes = set()
        for position, step in enumerate(self.operations, 1):
            code = step.code or f"OP{position * 10}"
            ensure(code.casefold() not in codes, "duplicate_operation", 422)
            codes.add(code.casefold())
            await job.station(step.stationId)
            requirements = []
            seen = set()
            for req in step.requirements:
                spec = await job.get(Resource, req.resourceId)
                ensure(spec.active and spec.id not in seen, "invalid_requirement")
                ensure(
                    spec.kind == "material" or spec.consumable or (req.quantity == 1 and not req.perPiece),
                    "single_asset",
                    422,
                )
                seen.add(spec.id)
                requirements.append(
                    {
                        "id": key(),
                        "resourceId": spec.id,
                        "code": spec.code,
                        "quantity": req.quantity,
                        "perPiece": req.perPiece,
                    }
                )
            route.append(
                {
                    "id": key(),
                    "code": code,
                    "reuseNote": step.reuseNote,
                    "name": step.name,
                    "stationId": step.stationId,
                    "requirements": requirements,
                    "fileIds": step.fileIds,
                    "requiredTypes": list(dict.fromkeys(step.requiredTypes)),
                }
            )
        version.version = self.version
        version.drawing = self.drawing
        version.requires_sign = self.requiresSign
        if self.inspection is not None:
            version.inspection = self.inspection.validated()
        version.file_ids = selected
        version.operations = route
        version.state = "draft"
        version.author_id = job.actor.person_id
        version.decisions = [*version.decisions, decision(job, "draft", self.note)]
        await job.put(version)
        return version.id, f"{product.code} · {version.version} · 保存工艺草稿"


class DraftOriginal(Original):
    """Null targets common files. An operation is a zero-based slot in this request only."""

    type: ProductFileKind
    operation: Annotated[int, Field(ge=0, lt=50)] | None = None


class UploadVersion(SaveVersion):
    kind: Literal["version.upload"]
    uploads: Annotated[list[DraftOriginal], Field(min_length=1, max_length=80)]

    async def execute(self, job: Job):
        # One nonce, one revision and one transaction. Never grant access to an
        # arbitrary supplied file just because the draft includes a new upload.
        job.require("drawings.receive")
        job.require("documents.read")
        ensure(
            all(u.operation is None or u.operation < len(self.operations) for u in self.uploads),
            "invalid_operation",
            422,
        )
        draft = self.model_copy(deep=True)
        fresh = set()
        total = 0
        for item in self.uploads:
            cmd = UploadFile(
                kind="file.upload", productId=self.productId, **item.model_dump(exclude={"operation"})
            )
            fid, _ = await cmd.execute(job)
            fresh.add(fid)
            total += (await job.get(FileRevision, fid)).size
            ensure(total <= MAX_FILE, "draft_size", 413)
            target = draft.fileIds if item.operation is None else draft.operations[item.operation].fileIds
            target.append(fid)
        entity, label = await draft.save_draft(job, frozenset(fresh))
        return entity, f"{label} · 新增 {len(fresh)} 份原件"


TRANSITIONS = {
    "sign": ("submitted", "submitted", "quality.decide", "质量会签"),
    "submit": ("draft", "submitted", "products.edit", "提交审核"),
    "approve": ("submitted", "approved", "versions.review", "审核通过"),
    "return": ("submitted", "returned", "versions.review", "退回修改"),
    "publish": ("approved", "published", "versions.publish", "发布"),
    "archive": ("published", "archived", "versions.publish", "停用"),
}


class VersionDecision(Action):
    # The precise permission is selected from a closed server-side transition table.
    kind: Literal["version.decide"]
    id: Id
    action: Literal["submit", "approve", "return", "publish", "archive", "sign"]
    note: Note = ""

    @property
    def right(self):
        return TRANSITIONS[self.action][2]

    async def execute(self, job: Job):
        version = await job.get(Version, self.id)
        old, new, _, label = TRANSITIONS[self.action]
        ensure(version.state == old, "invalid_state")
        if self.action in ("approve", "sign"):
            check_review(job, version)
        if self.action == "sign":
            ensure(version.requires_sign and version.decisions[-1]["action"] == "submit", "invalid_state")
            ensure(self.note, "reason_required", 422)
        if self.action == "approve" and version.requires_sign:
            ensure(version.decisions[-1]["action"] == "sign", "signature_required")
        for op in version.operations:
            job.check_station(op["stationId"])
        if self.action in ("return", "archive"):
            ensure(self.note, "reason_required", 422)
        else:
            await validate_route(job, version.operations)
            await check_documents(job, version)
        if self.action == "publish":
            product = await job.get(Product, version.product_id)
            ensure(product.active, "product_disabled")
            version.package_id = key()
            version.published_at = now()
        version.state = new
        entry = decision(job, self.action, self.note)
        if version.inspection:
            entry["independent"] = version.inspection["independent"]
        version.decisions = [*version.decisions, entry]
        return version.id, f"工艺 {version.version} · {label} · {self.note}"


class ArchiveSetup(Action):
    """Archive the operator's exact input selection. No automatic CAM validation."""

    right = "products.edit"
    kind: Literal["setup.archive"]
    versionId: Id
    operationId: Id
    modelId: Id
    partFileId: Id
    stockModelId: Id
    toolModelIds: Annotated[list[Id], Field(max_length=20)] = []
    fixtureModelIds: Annotated[list[Id], Field(max_length=12)] = []
    datum: Note = ""

    async def execute(self, job: Job):
        version = await job.get(Version, self.versionId)
        ensure(version.state == "published", "invalid_state")
        for op in version.operations:
            job.check_station(op["stationId"])
        step = next((op for op in version.operations if op["id"] == self.operationId), None)
        ensure(step, "not_found", 404)
        station = await job.station(step["stationId"])
        doc = await job.get(FileRevision, self.partFileId)
        ensure(
            doc.id in task_files(version, step["id"], set())
            and job.actor.can_view_file(doc.id)
            and doc.kind == "part",
            "part_required",
        )
        model = await job.get(ResourceModel, self.modelId)
        stock = await job.get(ResourceModel, self.stockModelId)
        asset = await job.db.scalar(
            select(Asset).where(
                Asset.station_id == station.id, Asset.resource_id == model.resource_id, Asset.active
            )
        )
        machine = await job.get(Resource, model.resource_id)
        ensure(asset and machine.active and machine.kind == "machine", "machine_required")
        material = await job.get(Resource, stock.resource_id)
        ensure(material.active and material.kind == "material", "stock_required")
        ensure(
            model.purpose != "display"
            and model.validation != "revoked"
            and stock.validation != "revoked"
            and model.purpose == stock.purpose
            and model.target == stock.target,
            "model_mismatch",
        )
        tools = []
        fixtures = []
        for ids, kind in ((self.toolModelIds, "toolAssembly"), (self.fixtureModelIds, "fixture")):
            ensure(len(set(ids)) == len(ids), "model_mismatch")
            for mid in ids:
                selected = await job.get(ResourceModel, mid)
                spec = await job.get(Resource, selected.resource_id)
                ensure(
                    spec.active
                    and spec.kind == kind
                    and selected.validation != "revoked"
                    and selected.purpose == model.purpose
                    and selected.target == model.target,
                    "model_mismatch",
                )
                ensure(job.actor.can_view_file(selected.file_id), "file_denied", 403)
                if kind == "fixture":
                    fixtures.append({"id": key(), "modelVersionId": mid})
                else:
                    tools.append({"id": key(), "assemblyVersionId": mid})
        ensure(
            job.actor.can_view_file(model.file_id) and job.actor.can_view_file(stock.file_id),
            "file_denied",
            403,
        )
        inputs = {
            "id": key(),
            "setupRevisionId": key(),
            "operationId": step["id"],
            "processVersionId": version.id,
            "purpose": "engineering" if model.purpose == "nc-simulation" else model.purpose,
            "target": model.target,
            "machine": {
                "stationId": station.id,
                "assetId": asset.id,
                "configRevisionId": str(job.revision),
                "modelVersionId": model.id,
            },
            "stockVersionId": stock.id,
            "partVersionId": doc.id,
            "tools": tools,
            "fixtures": fixtures,
            "datum": self.datum,
            "validation": "unverified",
            "reason": "仅记录选用的模型版本与装夹说明，未做加工验证",
        }
        inputs["digest"] = hashlib.sha256(
            json.dumps([inputs, version.file_ids, step], sort_keys=True).encode()
        ).hexdigest()
        job.db.add(
            Manifest(
                workshop_id=job.shop,
                id=inputs["id"],
                version_id=version.id,
                setup_id=inputs["setupRevisionId"],
                payload=inputs,
            )
        )
        return inputs["id"], f"{version.version} · {step['name']} · 归档 {model.target} 输入"
