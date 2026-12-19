"""Immutable, database-backed originals. Names are display metadata, never filesystem paths."""

import asyncio
import base64
import binascii
import hashlib
import io
import json
import re
import subprocess
import sys
import zipfile
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import APIRouter, Request, Response
from pydantic import Field
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import undefer

from ..config import API
from ..identity.api import Principal
from ..identity.tables import Membership
from .access import Scope
from .context import Action, Job
from .documents import task_files
from .fields import Code, Id, Name, Note, ensure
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
        location = FileRevision.area_id == scope.area_id
        if scope.area_id and "engineering.read" in scope.grants:
            # A multi-area author can retrieve their own unscoped uploads. This
            # does not expose the other shared originals to local technicians.
            location = or_(
                location, FileRevision.area_id.is_(None) & (FileRevision.created_by == member.person_id)
            )
        local = select(FileRevision.id).where(FileRevision.workshop_id == member.workshop_id, location)
        if not (scope.area_id and scope.area_full and "engineering.read" in scope.grants):
            local = local.where(FileRevision.created_by == member.person_id)
        ids.update(await db.scalars(local))
        programs = set(
            await db.scalars(
                select(FileRevision.id).where(
                    FileRevision.workshop_id == member.workshop_id, FileRevision.kind == "program"
                )
            )
        )
        query = (
            select(Version, Task.operation_id)
            .join(Batch, Batch.version_id == Version.id)
            .join(Task, Task.batch_id == Batch.id)
            .where(Task.workshop_id == member.workshop_id)
        )
        if scope.stations is not None:
            query = query.where(Task.station_id.in_(scope.stations))
        if "engineering.read" not in scope.grants:
            query = query.where(Task.operator_id == member.person_id, Task.state != "completed")
        for version, operation_id in await db.execute(query):
            ids.update(task_files(version, operation_id, programs))
    # Operator returns are evidence held by a station, never technical-library documents.
    ids.difference_update(
        await db.scalars(
            select(FileRevision.id).where(
                FileRevision.workshop_id == member.workshop_id, FileRevision.kind == "ncReturn"
            )
        )
    )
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
            contents = (
                self.content
                if isinstance(self.content, bytes)
                else base64.b64decode(self.content, validate=True)
            )
        except (ValueError, binascii.Error):
            ensure(False, "invalid_file", 422)
        limit = (
            64 * 1024 * 1024
            if kind == "model" and getattr(self, "purpose", "display") != "display"
            else MAX_FILE
        )
        ensure(0 < len(contents) <= limit, "file_size", 413)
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


ProductFileKind = Literal["drawing", "route", "program", "inspection", "fixture", "part", "process", "image"]


class UploadFile(Original):
    right = "drawings.receive"
    kind: Literal["file.upload"]
    productId: Id
    type: ProductFileKind

    async def execute(self, job: Job):
        if self.type != "drawing":
            job.require("products.edit")
        product = await job.get(Product, self.productId)
        ensure(product.active, "product_disabled")
        doc = await self.save(job, self.type, product.id)
        if self.type == "image":
            ext = self.name.rsplit(".", 1)[-1].lower()
            ensure(ext in {"png", "jpeg", "jpg", "webp"}, "invalid_file", 422)
            try:
                async with _previews:
                    preview = await asyncio.to_thread(render_page, doc.content, 0, ext)
                doc.thumbnail = preview["image"]
            except (KeyError, ValueError, OSError, subprocess.SubprocessError):
                ensure(False, "invalid_file", 422)
        if self.type == "drawing":
            prior = (
                await job.db.scalars(
                    select(FileRevision.sha256).where(
                        FileRevision.product_id == product.id,
                        FileRevision.kind == "drawing",
                        FileRevision.id != doc.id,
                        FileRevision.version == doc.version,
                    )
                )
            ).all()
            ensure(doc.sha256 not in prior, "drawing_duplicate")
            ensure(not prior, "drawing_conflict")
        return doc.id, f"上传 {product.code} · {doc.name} · {doc.version}"


class UploadModel(Original):
    right = "resources.edit"
    kind: Literal["model.upload"]
    resourceId: Id
    purpose: Literal["engineering", "cam", "nc-simulation", "display"]
    target: Name
    unit: Literal["mm", "m"]
    source: Name
    license: Name
    notes: Note = ""
    preferred: bool = False

    async def execute(self, job: Job):
        resource = await job.get(Resource, self.resourceId)
        ensure(resource.active, "resource_disabled")
        doc = await self.save(job, "model", None)
        if self.preferred:
            from .resources import clear_preference

            await clear_preference(job, resource.id, self.purpose, self.target)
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
                notes=self.notes,
                preferred=self.preferred,
            )
        )
        return model.id, f"模型登记 {resource.code} · {self.version} · {self.target}"


class BinaryModel(UploadModel):
    content: bytes = Field(exclude=True, repr=False, min_length=1, max_length=64 * 1024 * 1024)


def render_page(content: bytes, page: int, extension: str) -> dict:
    worker = Path(__file__).with_name("render_page.py")
    result = subprocess.run(
        [sys.executable, "-I", str(worker), str(page), extension],
        input=content,
        capture_output=True,
        timeout=10,
        check=True,
        env={},
    )
    return json.loads(result.stdout)


_previews = asyncio.Semaphore(3)


@router.get("/files/{file_id}/preview/{page}")
async def preview(
    request: Request, actor: Principal, workshop_id: str, file_id: Id, page: int, taskId: Id | None = None
) -> dict:
    actor.require("documents.read", workshop_id)
    ensure(1 <= page <= 10000 and set(request.query_params) <= {"taskId"}, "invalid_query", 422)
    ensure(actor.can_view_file(file_id), "not_found", 404)
    async with request.app.state.database.sessions() as db:
        doc = await db.scalar(
            select(FileRevision)
            .options(undefer(FileRevision.content))
            .where(FileRevision.workshop_id == workshop_id, FileRevision.id == file_id)
        )
        ensure(
            doc
            and (
                doc.kind in {"drawing", "inspection", "route", "fixture", "process", "image"}
                or (doc.kind == "program" and not taskId)
            ),
            "not_found",
            404,
        )
        if taskId:
            actor.require("tasks.read", workshop_id)
            pair = (
                await db.execute(
                    select(Task, Version)
                    .join(Batch, Task.batch_id == Batch.id)
                    .join(Version, Version.id == Batch.version_id)
                    .where(Task.id == taskId, Task.workshop_id == workshop_id)
                )
            ).one_or_none()
            ensure(pair and actor.can_view_station(pair[0].station_id), "not_found", 404)
            task, version = pair
            actor = actor.at_station(task.station_id)
            ensure(actor.can_view_file(file_id) and "tasks.read" in actor.grants, "not_found", 404)
            ensure(file_id in task_files(version, task.operation_id, set()), "not_found", 404)
            if "engineering.read" not in actor.grants:
                ensure(task.operator_id == actor.person_id and task.state != "completed", "not_found", 404)
        else:
            actor.require("engineering.read", workshop_id)
            ensure(actor.for_right("engineering.read").can_view_file(file_id), "not_found", 404)
        ensure(hashlib.sha256(doc.content).hexdigest() == doc.sha256, "file_damaged", 500)
        content, ext = doc.content, doc.name.rsplit(".", 1)[-1].lower()
        if doc.kind == "program":
            # Reading NC text exposes the original. Task and view-only rights never suffice.
            reader = actor.for_right("engineering.read").for_right("documents.download")
            ensure(reader.can_view_file(file_id), "not_found", 404)
            ensure(ext in {"nc", "cnc", "mpf", "spf", "tap", "gcode", "txt"}, "preview_unavailable", 422)
            ext = "txt"
    async with _previews:
        try:
            return await asyncio.to_thread(render_page, content, page, ext)
        except (ValueError, subprocess.SubprocessError, OSError):
            ensure(False, "preview_unavailable", 422)


@router.get("/scene-models/{model_id}/{level}")
async def display_model(
    request: Request, actor: Principal, workshop_id: str, model_id: Id, level: Literal["shop", "detail"]
) -> Response:
    """Resolve a published GLB by scene, never by an arbitrary original file ID."""
    from .layouts import catalogue, current_plan, revisions
    from .read import begin
    from .tables import Station

    actor.require("stations.read", workshop_id)
    ensure(not request.query_params, "invalid_query", 422)
    async with request.app.state.database.sessions() as db:
        await begin(db, workshop_id)
        models = await catalogue(db, workshop_id)
        scene = models.get(model_id)
        ensure(scene and scene.active, "not_found", 404)
        source_id = scene.detail_source_id if level == "detail" else scene.source_id
        facility = level == "shop" and scene.facility_file_id
        if facility:
            fid = scene.facility_file_id
        else:
            ensure(source_id, "not_found", 404)
            source = await db.scalar(
                select(ResourceModel)
                .join(Resource)
                .where(
                    ResourceModel.id == source_id,
                    ResourceModel.workshop_id == workshop_id,
                    ResourceModel.purpose == "display",
                    ResourceModel.validation != "revoked",
                    Resource.active,
                )
            )
            ensure(source, "not_found", 404)
            fid = source.file_id
        # The published visual may be previewed in the authorized catalogue. This does
        # not expose the engineering original or grant permission to download files.
        catalogue_view = "models.read" in actor.grants and (
            actor.area_full or ("documents.download" in actor.grants and actor.can_view_file(fid))
        )
        if actor.stations is not None or not catalogue_view:
            areas = [actor.area_id] if actor.area_id else actor.areas
            stations = list(
                await db.scalars(
                    select(Station).where(
                        Station.workshop_id == workshop_id, Station.active, Station.area_id.in_(areas)
                    )
                )
            )
            visible = False
            for rev in await revisions(db, workshop_id, areas):
                local = [s for s in stations if s.area_id == rev.area_id and actor.can_view_station(s.id)]
                current = current_plan(rev.plan, local, models)
                items = current["stations"] + (
                    current["fixtures"] if actor.at_area(rev.area_id).area_full else []
                )
                if any(i["modelId"] == scene.id for i in items):
                    visible = True
                    break
            if not visible:
                ensure(catalogue_view, "not_found", 404)
                if not facility:
                    await Job(db, actor, 0).get(ResourceModel, source_id)
        doc = await db.scalar(
            select(FileRevision)
            .options(undefer(FileRevision.content))
            .where(
                FileRevision.workshop_id == workshop_id,
                FileRevision.id == fid,
                FileRevision.kind == ("facility" if facility else "model"),
            )
        )
        ensure(doc and doc.name.lower().endswith(".glb"), "not_found", 404)
        ensure(hashlib.sha256(doc.content).hexdigest() == doc.sha256, "file_damaged", 500)
        return Response(
            doc.content,
            media_type="model/gltf-binary",
            headers={"Cache-Control": "private, no-store", "X-Content-SHA256": doc.sha256},
        )


@router.get("/files/{file_id}")
async def download(request: Request, actor: Principal, workshop_id: str, file_id: Id) -> Response:
    actor.require("documents.download", workshop_id)
    actor = actor.for_right("documents.download")
    ensure(actor.can_view_file(file_id), "not_found", 404)
    ensure(not request.query_params, "invalid_query", 422)
    async with request.app.state.database.sessions() as db:
        doc = await db.scalar(
            select(FileRevision)
            .options(undefer(FileRevision.content))
            .where(FileRevision.workshop_id == workshop_id, FileRevision.id == file_id)
        )
        ensure(doc and doc.kind != "ncReturn", "not_found", 404)
        if doc.kind in {"model", "facility"}:
            actor.require("models.read", workshop_id)
        if doc.kind == "model":
            mid = await db.scalar(select(ResourceModel.id).where(ResourceModel.file_id == doc.id))
            ensure(mid, "not_found", 404)
            await downloadable(Job(db, actor, 0), mid)
        ensure(hashlib.sha256(doc.content).hexdigest() == doc.sha256, "file_damaged", 500)
        return Response(
            doc.content,
            media_type="application/octet-stream",
            headers={
                "Content-Disposition": "attachment; filename*=UTF-8''" + quote(doc.name, safe=""),
                "X-Content-SHA256": doc.sha256,
            },
        )


async def downloadable(job, mid):
    model = await job.get(ResourceModel, mid)
    ensure(job.actor.can_view_file(model.file_id), "not_found", 404)
    resource = await job.get(Resource, model.resource_id)
    ensure(resource.active and model.validation != "revoked", "inactive_model")
    return model, resource


@router.get("/model-files")
async def model_bundle(request: Request, actor: Principal, workshop_id: str, ids: str) -> Response:
    """Only explicit, authorized revisions. Do not follow or unpack uploaded archives."""
    actor.require("models.read", workshop_id)
    actor.require("documents.download", workshop_id)
    actor = actor.for_right("models.read").for_right("documents.download")
    keys = ids.split(",")
    ensure(
        1 <= len(keys) <= 24
        and len(set(keys)) == len(keys)
        and all(re.fullmatch("[A-Za-z0-9_-]{1,32}", key) for key in keys),
        "invalid_query",
        422,
    )
    buf = io.BytesIO()
    manifest = []
    async with request.app.state.database.sessions() as db:
        from .read import begin

        job = Job(db, actor, await begin(db, workshop_id))
        rows = []
        for mid in keys:
            model, resource = await downloadable(job, mid)
            doc = await job.get(FileRevision, model.file_id)
            rows.append((doc, model, resource))
        ensure(sum(doc.size for doc, _, _ in rows) <= 128 * 1024 * 1024, "bundle_size", 413)
        with zipfile.ZipFile(buf, "w") as archive:
            for i, (doc, model, resource) in enumerate(rows, start=1):
                await db.refresh(doc, ["content"])
                ensure(hashlib.sha256(doc.content).hexdigest() == doc.sha256, "file_damaged", 500)
                safe = re.sub(r'[\\/:*?"<>|]', "_", doc.name).rstrip(" .")
                path = f"{i:02d}-{safe}"
                archive.writestr(path, doc.content)
                db.expire(doc, ["content"])
                manifest.append(
                    {
                        "path": path,
                        "fileName": doc.name,
                        "modelId": model.id,
                        "resource": resource.code,
                        "name": resource.name,
                        "type": resource.kind,
                        "version": model.version,
                        "purpose": model.purpose,
                        "target": model.target,
                        "unit": model.unit,
                        "source": model.source,
                        "license": model.license,
                        "notes": model.notes,
                        "sha256": doc.sha256,
                        "size": doc.size,
                        "preferred": model.preferred,
                    }
                )
            archive.writestr(
                "manifest.json",
                json.dumps(
                    {"revision": job.revision, "models": manifest}, indent=2, ensure_ascii=False
                ).encode("utf-8"),
            )
    return Response(
        buf.getvalue(),
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="MiniMOM-models.zip"'},
    )
