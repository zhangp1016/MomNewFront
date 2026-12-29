"""DNC hand-off ledger. A browser download or a manual return is not a CNC acknowledgement."""

import hashlib
from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import APIRouter, Request, Response
from pydantic import Field, PrivateAttr
from sqlalchemy import select

from ..config import API
from ..identity.api import Principal
from .context import Action, Job, iso
from .fields import Id, Name, ensure
from .files import Original
from .monitoring import entry, installed
from .tables import Batch, FileRevision, Product, ProgramIssue, Task, Version, now

router = APIRouter(prefix=API + "/workshops/{workshop_id}", tags=["programs"])
PENDING = ("prepared", "retrieved", "received")


async def invalidate(job, condition, reason):
    rows = await job.db.scalars(
        select(ProgramIssue).where(
            ProgramIssue.workshop_id == job.shop, condition, ProgramIssue.state.in_(PENDING)
        )
    )
    for row in rows:
        row.state = "revoked"
        row.events = [*row.events, entry(job, "revoke", reason)]


async def eligible(job, task_id, asset_id, file_id):
    """Repeat all checks when handing out bytes and confirming physical receipt."""
    task = await job.get(Task, task_id)
    station = await job.station(task.station_id)
    machine = await installed(job.db, station)
    ensure(machine and machine.id == asset_id and station.kind not in ("manual", "qc"), "machine_required")
    batch = await job.get(Batch, task.batch_id)
    ensure(not batch.technical_hold, "technical_hold")
    ensure(task.state in {"ready", "running"} and not batch.frozen, "program_unavailable")
    busy = await job.db.scalar(
        select(Task.id).where(
            Task.station_id == station.id, Task.state.in_(("running", "blocked")), Task.id != task.id
        )
    )
    ensure(not busy, "station_busy")
    version = await job.get(Version, batch.version_id)
    product = await job.get(Product, version.product_id)
    ensure(product.active and version.state == "published" and version.package_id, "version_required")
    if product.current_drawing:
        ensure(
            product.current_drawing == version.drawing
            and await job.db.scalar(
                select(FileRevision.id).where(
                    FileRevision.product_id == product.id,
                    FileRevision.id.in_(version.file_ids),
                    FileRevision.kind == "drawing",
                    FileRevision.version == version.drawing,
                )
            ),
            "drawing_outdated",
        )
    op = next((step for step in version.operations if step["id"] == task.operation_id), None)
    ensure(
        op
        and op["stationId"] == station.id
        and file_id in op.get("fileIds", [])
        and file_id in version.file_ids,
        "program_scope",
    )
    ensure(job.actor.can_view_file(file_id), "file_denied", 403)
    doc = await job.get(FileRevision, file_id)
    ensure(doc.kind == "program" and doc.product_id == version.product_id, "program_scope")
    return (
        task,
        version,
        doc,
        {
            "station": station.code,
            "machine": machine.code,
            "batch": batch.number,
            "operation": task.name,
            "version": version.version,
            "drawing": version.drawing,
            "packageId": version.package_id,
            "name": doc.name,
            "fileVersion": doc.version,
            "sha256": doc.sha256,
            "size": doc.size,
        },
    )


async def check_issue(job, row):
    ensure(now() < row.expires_at, "program_expired")
    task, version, doc, target = await eligible(job, row.task_id, row.asset_id, row.file_id)
    ensure(
        task.station_id == row.station_id
        and task.operation_id == row.operation_id
        and version.id == row.version_id
        and target == row.target,
        "program_unavailable",
    )
    return task, doc


class IssueProgram(Action):
    right = "programs.issue"
    kind: Literal["program.issue"]
    taskId: Id
    assetId: Id
    fileId: Id
    validHours: Annotated[int, Field(ge=1, le=168)] = 24

    async def execute(self, job: Job):
        job.require("documents.download")
        task, version, doc, target = await eligible(job, self.taskId, self.assetId, self.fileId)
        exists = await job.db.scalar(
            select(ProgramIssue.id).where(
                ProgramIssue.task_id == task.id,
                ProgramIssue.file_id == doc.id,
                ProgramIssue.state.in_((*PENDING, "different")),
            )
        )
        ensure(not exists, "program_pending")
        issue = await job.put(
            ProgramIssue(
                workshop_id=job.shop,
                task_id=task.id,
                asset_id=self.assetId,
                station_id=task.station_id,
                operation_id=task.operation_id,
                version_id=version.id,
                file_id=doc.id,
                expires_at=now() + self.validHours * 3600,
                state="prepared",
                target=target,
                events=[entry(job, "prepare", "锁定工序、目标实物与批准版")],
            )
        )
        return issue.id, f"{target['machine']} · 程序交接 · {doc.name} · {doc.version}"


async def authorized(job, issue_id):
    issue = await job.get(ProgramIssue, issue_id)
    job.check_station(issue.station_id)
    job.actor = job.actor.at_station(issue.station_id)
    if "programs.issue" not in job.actor.grants:
        task = await job.get(Task, issue.task_id)
        ensure(
            task.operator_id == job.actor.person_id
            and task.station_id == issue.station_id
            and task.state != "completed"
            and job.actor.can_view_file(issue.file_id),
            "not_operator",
            403,
        )
    return issue


async def original(job, doc):
    await job.db.refresh(doc, ["content"])
    ensure(hashlib.sha256(doc.content).hexdigest() == doc.sha256, "file_damaged", 500)
    return Response(
        doc.content,
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": "attachment; filename*=UTF-8''" + quote(doc.name, safe=""),
            "X-Content-SHA256": doc.sha256,
        },
    )


class TakeProgram(Action):
    right = "programs.issue"
    kind: Literal["program.take"]
    id: Id
    _download: Response | None = PrivateAttr(default=None)

    async def execute(self, job: Job):
        job.require("documents.download")
        row = await authorized(job, self.id)
        ensure(row.state in ("prepared", "retrieved"), "invalid_state")
        _, doc = await check_issue(job, row)
        self._download = await original(job, doc)
        row.state = "retrieved"
        row.events = [*row.events, entry(job, "take", "服务端提供批准版原件")]
        return row.id, f"{row.target['machine']} · 程序取件 · {doc.name}"


class ProgramStep(Action):
    right = "programs.receive"
    kind: Literal["program.act"]
    id: Id
    action: Literal["receive", "review", "revoke"]
    note: Name

    async def execute(self, job: Job):
        row = await authorized(job, self.id)
        if self.action == "receive":
            ensure(row.state == "retrieved", "invalid_state")
            await check_issue(job, row)
            row.state = "received"
            label = "人工签收"
        elif self.action == "review":
            job.require("programs.issue")
            ensure(row.state == "different", "invalid_state")
            row.state = "reviewed"
            label = "差异复核"
        else:
            job.require("programs.issue")
            ensure(row.state in PENDING, "invalid_state")
            row.state = "revoked"
            label = "撤销交接"
        row.events = [*row.events, entry(job, self.action, self.note)]
        return row.id, f"{row.target['machine']} · {label} · {row.target['name']}"


def compare_bytes(approved: bytes, returned: bytes) -> dict:
    """Report the first differing byte, without decoding or interpreting an NC program."""
    if approved == returned:
        return {"match": True}
    common = min(len(approved), len(returned))
    start = 0
    while start < common:
        end = min(start + 8192, common)
        if approved[start:end] != returned[start:end]:
            start = next(i for i in range(start, end) if approved[i] != returned[i])
            break
        start = end
    return {
        "match": False,
        "firstByte": start + 1,
        "line": approved.count(b"\n", 0, start) + 1,
        "onlyLineEndings": approved.replace(b"\r\n", b"\n") == returned.replace(b"\r\n", b"\n"),
    }


class ReturnProgram(Original):
    right = "programs.receive"
    kind: Literal["program.return"]
    id: Id

    async def execute(self, job: Job):
        row = await authorized(job, self.id)
        ensure(row.state == "received" and not row.return_id, "invalid_state")
        approved = await job.get(FileRevision, row.file_id)
        await job.db.refresh(approved, ["content"])
        ensure(hashlib.sha256(approved.content).hexdigest() == row.target["sha256"], "file_damaged", 500)
        returned = await self.save(job, "ncReturn", None)
        row.return_id = returned.id
        row.comparison = compare_bytes(approved.content, returned.content)
        same = row.comparison["match"]
        row.state = "matched" if same else "different"
        label = "回传内容一致" if same else "回传内容有差异"
        row.events = [*row.events, entry(job, "return", label)]
        return row.id, f"{row.target['machine']} · {label} · {returned.name}"


@router.get("/program-returns/{issue_id}")
async def returned_file(request: Request, actor: Principal, workshop_id: str, issue_id: Id):
    from .read import begin

    actor.require("programs.issue", workshop_id)
    actor.require("documents.download", workshop_id)
    actor = actor.for_right("programs.issue").for_right("documents.download")
    ensure(not request.query_params, "invalid_query", 422)
    async with request.app.state.database.sessions() as db:
        job = Job(db, actor, await begin(db, workshop_id))
        row = await authorized(job, issue_id)
        ensure(row.return_id, "not_found", 404)
        doc = await job.get(FileRevision, row.return_id)
        ensure(doc.kind == "ncReturn", "not_found", 404)
        return await original(job, doc)


async def issues(job, station_id):
    if "programs.receive" not in job.actor.grants:
        return []
    query = select(ProgramIssue, FileRevision).outerjoin(
        FileRevision, ProgramIssue.return_id == FileRevision.id
    )
    query = query.where(ProgramIssue.workshop_id == job.shop, ProgramIssue.station_id == station_id)
    if "programs.issue" not in job.actor.grants:
        query = query.join(Task, Task.id == ProgramIssue.task_id).where(
            Task.operator_id == job.actor.person_id,
            Task.station_id == station_id,
            Task.state != "completed",
            ProgramIssue.file_id.in_(job.actor.files),
        )
    rows = await job.db.execute(
        query.order_by(
            ProgramIssue.state.in_((*PENDING, "different")).desc(),
            ProgramIssue.created_at.desc(),
            ProgramIssue.id,
        ).limit(50)
    )
    return [
        {
            "id": row.id,
            "taskId": row.task_id,
            "assetId": row.asset_id,
            "fileId": row.file_id,
            "state": row.state,
            "target": row.target,
            "events": row.events,
            "createdAt": iso(row.created_at),
            "expiresAt": iso(row.expires_at),
            "expired": row.state in ("prepared", "retrieved") and row.expires_at <= now(),
            "comparison": row.comparison,
            "returned": {"name": doc.name, "sha256": doc.sha256, "size": doc.size} if doc else None,
        }
        for row, doc in rows
    ]
