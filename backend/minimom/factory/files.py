"""Immutable, database-backed originals. Names are display metadata, never filesystem paths."""

import base64
import binascii
import hashlib
from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import APIRouter, Request, Response
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import undefer

from ..config import API
from ..identity.api import Principal
from ..identity.tables import Membership
from .access import Scope
from .context import Action, Job
from .fields import Code, Id, Name, ensure
from .tables import Account, Batch, FileRevision, Product, Resource, ResourceModel, Task, Version

router = APIRouter(prefix=API + "/workshops/{workshop_id}", tags=["files"])
MAX_FILE = 10 * 1024 * 1024


async def allowed_files(db: AsyncSession, member: Membership, scope: Scope) -> frozenset[str]:
    if "documents.read" not in scope.grants:
        return frozenset()
    account = await db.scalar(select(Account).where(Account.membership_id == member.id))
    ids = set(member.file_ids)
    if not account:
        return frozenset(ids)
    # Only technical/document roles with workshop-wide access may see the whole library.
    if scope.stations is None and "engineering.read" in scope.grants:
        ids.update(
            await db.scalars(select(FileRevision.id).where(FileRevision.workshop_id == member.workshop_id))
        )
    else:
        local = select(FileRevision.id).where(
            FileRevision.workshop_id == member.workshop_id,
            FileRevision.area_id == scope.area_id,
        )
        if not (scope.area_id and scope.area_full and "engineering.read" in scope.grants):
            local = local.where(FileRevision.created_by == member.person_id)
        ids.update(await db.scalars(local))
        query = (
            select(Version.file_ids)
            .join(Batch, Batch.version_id == Version.id)
            .join(Task, Task.batch_id == Batch.id)
            .where(Task.workshop_id == member.workshop_id)
        )
        if scope.stations is not None:
            query = query.where(Task.station_id.in_(scope.stations))
        if "engineering.read" not in scope.grants:
            query = query.where(Task.operator_id == member.person_id, Task.state != "completed")
        for group in await db.scalars(query):
            ids.update(group)
    return frozenset(ids)


class Original(Action):
    name: Name
    version: Code
    content: Annotated[str, Field(min_length=4, max_length=14_000_000)]

    async def save(self, job: Job, kind: str, product_id: str | None):
        ensure(
            not any(c in self.name for c in ("/", "\\", "\x00")) and self.name not in {".", ".."},
            "invalid_name",
            422,
        )
        try:
            contents = base64.b64decode(self.content, validate=True)
        except (ValueError, binascii.Error):
            ensure(False, "invalid_file", 422)
        ensure(0 < len(contents) <= MAX_FILE, "file_size", 413)
        return await job.put(
            FileRevision(
                workshop_id=job.shop,
                area_id=job.actor.area_id,
                product_id=product_id,
                kind=kind,
                name=self.name,
                version=self.version,
                content=contents,
                size=len(contents),
                sha256=hashlib.sha256(contents).hexdigest(),
                created_by=job.actor.person_id,
            )
        )


class UploadFile(Original):
    right = "drawings.receive"
    kind: Literal["file.upload"]
    productId: Id
    type: Literal["drawing", "route", "program", "inspection", "fixture", "part", "process"]

    async def execute(self, job: Job):
        if self.type != "drawing":
            job.require("products.edit")
        product = await job.get(Product, self.productId)
        ensure(product.active, "product_disabled")
        doc = await self.save(job, self.type, product.id)
        return doc.id, f"上传 {product.code} · {doc.name} · {doc.version}"


class UploadModel(Original):
    right = "resources.edit"
    kind: Literal["model.upload"]
    resourceId: Id
    purpose: Literal["cam", "nc-simulation", "display"]
    target: Name
    unit: Literal["mm", "m"]
    source: Name
    license: Name

    async def execute(self, job: Job):
        resource = await job.get(Resource, self.resourceId)
        ensure(resource.active, "resource_disabled")
        doc = await self.save(job, "model", None)
        model = await job.put(
            ResourceModel(
                workshop_id=job.shop,
                resource_id=resource.id,
                file_id=doc.id,
                version=self.version,
                purpose=self.purpose,
                target=self.target,
                unit=self.unit,
                source=self.source,
                license=self.license,
            )
        )
        return model.id, f"模型登记 {resource.code} · {self.version} · {self.target}"


@router.get("/files/{file_id}")
async def download(request: Request, actor: Principal, workshop_id: str, file_id: Id) -> Response:
    actor.require("documents.download", workshop_id)
    ensure(actor.can_view_file(file_id), "not_found", 404)
    ensure(not request.query_params, "invalid_query", 422)
    async with request.app.state.database.sessions() as db:
        doc = await db.scalar(
            select(FileRevision)
            .options(undefer(FileRevision.content))
            .where(FileRevision.workshop_id == workshop_id, FileRevision.id == file_id)
        )
        ensure(doc, "not_found", 404)
        ensure(hashlib.sha256(doc.content).hexdigest() == doc.sha256, "file_damaged", 500)
        return Response(
            doc.content,
            media_type="application/octet-stream",
            headers={
                "Content-Disposition": "attachment; filename*=UTF-8''" + quote(doc.name, safe=""),
                "X-Content-SHA256": doc.sha256,
            },
        )
