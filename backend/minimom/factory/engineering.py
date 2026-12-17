"""Editing, approval and publication of revision-bound machining routes."""

import hashlib
import json
from typing import Annotated, Literal

from pydantic import Field
from sqlalchemy import select

from ..identity.tables import key, now
from .context import Action, Job, iso
from .fields import Code, Count, Id, Input, Name, Note, ensure
from .tables import Asset, FileRevision, Manifest, Product, Resource, ResourceModel, Version


class SaveProduct(Action):
    right = "products.edit"
    kind: Literal["product.save"]
    id: Id | None = None
    code: Code
    name: Name
    category: Name
    material: Name
    drawingNo: Name
    customer: Name
    active: bool = True

    async def execute(self, job: Job):
        product = await job.get(Product, self.id) if self.id else Product(workshop_id=job.shop)
        product.code = self.code
        product.name = self.name
        product.category = self.category
        product.material = self.material
        product.drawing_no = self.drawingNo
        product.customer = self.customer
        product.active = self.active
        await job.put(product)
        return product.id, f"产品 {product.code} · {product.name}"


class Requirement(Input):
    resourceId: Id
    quantity: Count = 1


class Operation(Input):
    name: Name
    stationId: Id
    requirements: Annotated[list[Requirement], Field(max_length=30)] = []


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
    operations: Annotated[list[Operation], Field(min_length=1, max_length=50)]
    fileIds: Annotated[list[Id], Field(max_length=80)] = []

    async def execute(self, job: Job):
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
        for fid in self.fileIds:
            doc = await job.get(FileRevision, fid)
            ensure(doc.product_id == product.id and job.actor.can_view_file(fid), "file_denied", 403)
        route = []
        for step in self.operations:
            await job.station(step.stationId)
            requirements = []
            seen = set()
            for req in step.requirements:
                spec = await job.get(Resource, req.resourceId)
                ensure(spec.active and spec.id not in seen, "invalid_requirement")
                ensure(spec.kind == "material" or req.quantity == 1, "single_asset", 422)
                seen.add(spec.id)
                requirements.append(
                    {"id": key(), "resourceId": spec.id, "code": spec.code, "quantity": req.quantity}
                )
            route.append(
                {"id": key(), "name": step.name, "stationId": step.stationId, "requirements": requirements}
            )
        version.version = self.version
        version.drawing = self.drawing
        version.file_ids = self.fileIds
        version.operations = route
        version.state = "draft"
        version.author_id = job.actor.person_id
        version.decisions = [*version.decisions, decision(job, "draft", "")]
        await job.put(version)
        return version.id, f"{product.code} · {version.version} · 保存工艺草稿"


TRANSITIONS = {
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
    action: Literal["submit", "approve", "return", "publish", "archive"]
    note: Note = ""

    @property
    def right(self):
        return TRANSITIONS[self.action][2]

    async def execute(self, job: Job):
        version = await job.get(Version, self.id)
        old, new, _, label = TRANSITIONS[self.action]
        ensure(version.state == old, "invalid_state")
        for op in version.operations:
            job.check_station(op["stationId"])
        if self.action in ("return", "archive"):
            ensure(self.note, "reason_required", 422)
        else:
            await validate_route(job, version.operations)
            ensure(all(job.actor.can_view_file(fid) for fid in version.file_ids), "file_denied", 403)
        if self.action == "publish":
            product = await job.get(Product, version.product_id)
            ensure(product.active, "product_disabled")
            version.package_id = key()
            version.published_at = now()
        version.state = new
        version.decisions = [*version.decisions, decision(job, self.action, self.note)]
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
            doc.id in version.file_ids and job.actor.can_view_file(doc.id) and doc.kind == "part",
            "part_required",
        )
        model = await job.get(ResourceModel, self.modelId)
        stock = await job.get(ResourceModel, self.stockModelId)
        asset = await job.db.scalar(
            select(Asset).where(
                Asset.station_id == station.id, Asset.resource_id == model.resource_id, Asset.active
            )
        )
        ensure(asset and (await job.get(Resource, asset.resource_id)).kind == "machine", "machine_required")
        ensure((await job.get(Resource, stock.resource_id)).kind == "material", "stock_required")
        ensure(
            model.purpose != "display"
            and model.validation != "revoked"
            and stock.validation != "revoked"
            and model.purpose == stock.purpose
            and model.target == stock.target,
            "model_mismatch",
        )
        inputs = {
            "id": key(),
            "setupRevisionId": key(),
            "operationId": step["id"],
            "processVersionId": version.id,
            "purpose": model.purpose,
            "target": model.target,
            "machine": {
                "stationId": station.id,
                "assetId": asset.id,
                "configRevisionId": str(job.revision),
                "modelVersionId": model.id,
            },
            "stockVersionId": stock.id,
            "partVersionId": doc.id,
            "tools": [],
            "fixtures": [],
            "validation": "unverified",
            "reason": "仅归档输入，刀具、夹具及工程适用性待外部核验",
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
