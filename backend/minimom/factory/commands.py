"""Command IDs are unique per operator and workshop, including across browser restarts."""

import base64
import binascii
import hashlib
import json
from typing import Annotated

from fastapi import APIRouter, Path, Request, Response
from pydantic import Field, ValidationError
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import API
from ..errors import Problem
from ..identity.api import Principal
from ..identity.service import current
from .appearances import BinaryAppearance, BinaryFacility, LinkAppearance, SaveAppearance
from .areas import AreaStatus, SaveArea, SaveFactory
from .categories import DeleteCategory, MoveProducts, SaveCategory
from .context import Job
from .devices import CloseChannel, OpenChannel
from .directory import AssignStation, PersonStatus, RenameWorkshop, SavePerson, SaveStation, StationTemplate
from .drawings import EffectiveDrawing, FileDrawing, ReceiveDrawing
from .engineering import ArchiveSetup, SaveProduct, SaveVersion, UploadVersion, VersionDecision
from .exceptions import AdjustDelivery, AdjustOrder, CorrectReport, FirstArticle, Replenish
from .fields import Input, ensure
from .files import BinaryModel, UploadFile, UploadModel
from .handoffs import HandoffAction
from .imports import ImportRows
from .installation_types import SaveEquipmentType, SaveStationProfile
from .inventory import ReturnStock, StockCount
from .layouts import CopyPreset, PresetVisibility, SaveLayout, SaveSceneModel, SceneStatus
from .maintenance import RecordService
from .model_access import ReleaseModel, SaveClient
from .monitoring import ReportCase, ReviewCase
from .numbering import NumberedAction, SaveNumbering
from .point_checks import ReviewPoints
from .production import (
    AssignTask,
    ChangeVersion,
    CreateDelivery,
    CreateOrder,
    DeleteDraft,
    Dispatch,
    Disposition,
    Report,
    ReturnAsset,
    SaveDraft,
    TaskAction,
    TechnicalDecision,
    UpdateOrder,
    UseAsset,
)
from .programs import IssueProgram, ProgramStep, ReturnProgram, TakeProgram
from .resources import Calibrate, PreferModel, RevokeModel, SaveAsset, SaveResource
from .shift import ConfirmShift, ShiftPage, review_shift
from .tables import Change, Task, Trace, Workspace

router = APIRouter(prefix=API + "/workshops/{workshop_id}", tags=["factory"])
Command = (
    SavePerson
    | SaveFactory
    | ImportRows
    | ConfirmShift
    | SaveArea
    | AreaStatus
    | PersonStatus
    | RenameWorkshop
    | SaveStation
    | StationTemplate
    | SaveSceneModel
    | CopyPreset
    | PresetVisibility
    | SaveClient
    | ReleaseModel
    | SaveAppearance
    | LinkAppearance
    | SceneStatus
    | SaveLayout
    | AssignStation
    | SaveCategory
    | DeleteCategory
    | MoveProducts
    | SaveProduct
    | FileDrawing
    | EffectiveDrawing
    | TechnicalDecision
    | SaveVersion
    | VersionDecision
    | ArchiveSetup
    | CreateOrder
    | CreateDelivery
    | AdjustDelivery
    | AdjustOrder
    | Replenish
    | CorrectReport
    | FirstArticle
    | SaveDraft
    | DeleteDraft
    | UpdateOrder
    | Dispatch
    | ChangeVersion
    | TaskAction
    | AssignTask
    | UseAsset
    | ReturnAsset
    | ReturnStock
    | StockCount
    | Report
    | HandoffAction
    | Disposition
    | SaveResource
    | SaveNumbering
    | SaveEquipmentType
    | SaveStationProfile
    | SaveAsset
    | Calibrate
    | RevokeModel
    | PreferModel
    | OpenChannel
    | CloseChannel
    | ReviewPoints
    | RecordService
    | ReportCase
    | ReviewCase
    | IssueProgram
    | ProgramStep
)


class RequestFields(Input):
    nonce: Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{16,36}$")]
    revision: Annotated[int, Field(ge=0, le=9007199254740991)]


class Envelope(RequestFields):
    command: Annotated[Command, Field(discriminator="kind")]


class ModelUpload(RequestFields):
    command: Annotated[BinaryModel | BinaryAppearance | BinaryFacility, Field(discriminator="kind")]


class Download(RequestFields):
    command: TakeProgram


class Upload(RequestFields):
    command: Annotated[
        UploadFile | UploadVersion | UploadModel | ReceiveDrawing | ReturnProgram, Field(discriminator="kind")
    ]


def receipt(event: Change, replay: bool = False):
    return {"revision": event.revision, "id": event.entity_id, "kind": event.action, "replay": replay}


async def check_revision(
    db: AsyncSession, actor, space: Workspace, data: Envelope | Upload | ModelUpload | Download
) -> None:
    """Allow concurrent floor work on independent batches, under the same workshop lock.

    Every action in the allowlist appends a Trace in the business transaction.
    Changes to reference data, permissions, quality or the target batch still
    require an explicit review. Inventory and station locks are checked at execution.
    """
    if data.revision == space.revision:
        return
    command = data.command
    ensure(
        data.revision < space.revision
        and isinstance(command, (TaskAction, AssignTask, UseAsset, Report, HandoffAction)),
        "revision_conflict",
    )
    non_task_change = await db.scalar(
        select(Change.revision)
        .where(
            Change.workshop_id == space.workshop_id,
            Change.revision > data.revision,
            Change.action.not_in(("task.act", "task.assign", "task.use", "task.report", "handoff.act")),
        )
        .limit(1)
    )
    ensure(non_task_change is None, "revision_conflict")
    task_id = command.id
    if isinstance(command, HandoffAction):
        from .tables import Handoff

        row = await db.get(Handoff, command.id)
        ensure(row and row.workshop_id == space.workshop_id, "revision_conflict")
        task_id = row.target_id if command.action == "receive" else row.source_id
    task = await db.get(Task, task_id)
    ensure(
        task and task.workshop_id == space.workshop_id and actor.can_view_station(task.station_id),
        "revision_conflict",
    )
    change = await db.scalar(
        select(Trace.id)
        .where(
            Trace.workshop_id == space.workshop_id,
            Trace.batch_id == task.batch_id,
            Trace.revision > data.revision,
        )
        .limit(1)
    )
    ensure(change is None, "revision_conflict")


async def commit(
    request: Request, actor: Principal, workshop_id: str, data: Envelope | Upload | ModelUpload | Download
):
    cmd = data.command
    actor.require(cmd.right, workshop_id)
    ensure(not request.query_params, "invalid_query", 422)
    ensure(request.headers.get("X-MiniMOM-Scope"), "scope_required", 428)
    state = request.app.state
    # SecretStr stays masked. Never store a fast hash of a password in an audit record.
    payload = cmd.model_dump(mode="json")
    # Old clients retain the same nonce fingerprint after optional fields were introduced.
    if isinstance(cmd, NumberedAction) and not cmd.autoNumber:
        payload.pop("autoNumber")
    if isinstance(cmd, SaveResource) and "stationType" not in cmd.model_fields_set:
        payload.pop("stationType")
    if isinstance(cmd, (SaveResource, SaveAsset, SaveStation)):
        for key in (
            "equipmentTypeId",
            "stationProfileId",
            "confirmEquipmentTypeId",
            "retireStation",
            "useTypeAppearance",
        ):
            if key not in cmd.model_fields_set:
                payload.pop(key, None)
    if isinstance(cmd, SaveAsset) and cmd.confirmStationType is None:
        payload.pop("confirmStationType")
    if isinstance(cmd, Dispatch) and cmd.opening is None:
        payload.pop("opening")
    if isinstance(cmd, Dispatch) and not cmd.firstArticle:
        payload.pop("firstArticle")
    if isinstance(cmd, Disposition) and not cmd.reworkTaskId:
        payload.pop("reworkTaskId")
    if isinstance(cmd, FirstArticle) and not cmd.measurements:
        payload.pop("measurements")
    if isinstance(cmd, SaveLayout):
        for pose in payload["stations"]:
            for field in ("stationProfileId", "confirmEquipmentTypeId"):
                if pose[field] is None:
                    pose.pop(field)
            if pose["confirmStationType"] is None:
                pose.pop("confirmStationType")
            if pose["installAssetId"] is None:
                pose.pop("installAssetId")
            if not pose["reserved"]:
                pose.pop("reserved")
    if isinstance(cmd, SaveVersion):
        if cmd.inspection is None:
            payload.pop("inspection")
        if not cmd.note:
            payload.pop("note")
        for op in payload["operations"]:
            if op["code"] is None:
                op.pop("code")
            if not op["reuseNote"]:
                op.pop("reuseNote")
    if isinstance(cmd, SaveProduct):
        # The previous clients omit categoryId/tags. An explicit null categoryId
        # clears a selection, whereas an absent field retains the legacy value.
        for key in ("categoryId", "tags"):
            if key not in cmd.model_fields_set:
                payload.pop(key)
    if isinstance(cmd, (BinaryModel, BinaryAppearance, BinaryFacility)):
        payload["_sha256"] = hashlib.sha256(cmd.content).hexdigest()
    if actor.area_id:
        payload["_scope"] = actor.area_id
    fingerprint = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
    async with state.database.transaction() as db:
        if db.get_bind().dialect.name == "sqlite":
            await db.execute(text("BEGIN IMMEDIATE"))
        space = await db.scalar(
            select(Workspace).where(Workspace.workshop_id == workshop_id).with_for_update()
        )
        ensure(space, "module_not_connected", 503)
        # Re-check after the workshop lock. An earlier command may have revoked the session.
        # Match session_identity's business day for an offline sample build.
        # A live app has sample_date=None and still re-evaluates the actual day.
        fresh = await current(
            db, request.cookies.get(state.settings.cookie, ""), business_date=state.sample_date
        )
        ensure(fresh == actor, "scope_changed", 403)
        prior = await db.scalar(
            select(Change).where(
                Change.workshop_id == workshop_id,
                Change.actor_id == actor.person_id,
                Change.nonce == data.nonce,
            )
        )
        if prior:
            ensure(prior.fingerprint == fingerprint, "idempotency_conflict")
            return receipt(prior, True)
        await check_revision(db, actor, space, data)
        space.revision += 1
        job = Job(db, actor.for_right(cmd.right), space.revision, state.mdc)
        entity, description = await cmd.execute(job)
        event = Change(
            workshop_id=workshop_id,
            revision=space.revision,
            nonce=data.nonce,
            fingerprint=fingerprint,
            actor_id=actor.person_id,
            actor_name=actor.name,
            action=cmd.kind,
            entity_id=entity,
            description=description[:400],
            request_id=request.state.request_id,
        )
        db.add(event)
        result = receipt(event)
        # Only the first response contains the one-time gateway key. No audit/nonce replay can recover it.
        if isinstance(cmd, OpenChannel):
            result["observationKey"] = cmd._key
        return result


@router.post("/operations/reconcile")
async def reconcile(request: Request, actor: Principal, workshop_id: str, query: ShiftPage) -> dict:
    from .read import begin

    actor.require("orders.plan", workshop_id)
    ensure(not request.query_params, "invalid_query", 422)
    async with request.app.state.database.sessions() as db:
        revision = await begin(db, workshop_id)
        return await review_shift(db, actor.for_right("orders.plan"), revision, query)


@router.get("/receipts/{nonce}")
async def check_receipt(
    request: Request,
    actor: Principal,
    workshop_id: str,
    nonce: Annotated[str, Path(pattern=r"^[a-zA-Z0-9_-]{16,36}$")],
) -> dict:
    """A missing receipt is inconclusive. Never expose the payload, entity, key or other users."""
    ensure(actor.workshop_id == workshop_id, "access_denied", 403)
    ensure(request.headers.get("X-MiniMOM-Scope"), "scope_required", 428)
    ensure(not request.query_params, "invalid_query", 422)
    async with request.app.state.database.sessions() as db:
        row = (
            await db.execute(
                select(Change.revision, Change.action).where(
                    Change.workshop_id == workshop_id,
                    Change.actor_id == actor.person_id,
                    Change.nonce == nonce,
                )
            )
        ).one_or_none()
    if not row:
        return {"recorded": False}
    return {"recorded": True, "revision": row.revision, "kind": row.action}


@router.post("/commands")
async def apply_command(request: Request, actor: Principal, workshop_id: str, data: Envelope) -> dict:
    try:
        return await commit(request, actor, workshop_id, data)
    except IntegrityError:
        raise Problem(409, "duplicate_record") from None


@router.post("/uploads")
async def upload(request: Request, actor: Principal, workshop_id: str, data: Upload) -> dict:
    try:
        return await commit(request, actor, workshop_id, data)
    except IntegrityError:
        raise Problem(409, "duplicate_record") from None


@router.post("/model-originals")
async def store_model(request: Request, actor: Principal, workshop_id: str) -> dict:
    """Send the original once, without a large JSON/base64 copy. Metadata carries no credentials."""
    actor.require("resources.edit", workshop_id)
    raw = request.headers.get("X-MiniMOM-Model", "")
    ensure(0 < len(raw) <= 7000, "invalid_file", 422)
    try:
        # Batch appearance updates carry the UTF-8 station list in front of the GLB
        # bytes. Existing engineering clients keep the base64 metadata header.
        framed = raw.startswith("json:")
        if framed:
            size = raw[5:]
            ensure(size.isascii() and size.isdecimal() and len(size) <= 5, "invalid_file", 422)
            offset = int(size)
            ensure(0 < offset <= 32768, "invalid_file", 422)
            body = await request.body()
            ensure(offset < len(body), "invalid_file", 422)
            metadata = json.loads(body[:offset].decode("utf-8"))
        else:
            metadata = json.loads(base64.b64decode(raw, validate=True))
        ensure(isinstance(metadata, dict) and isinstance(metadata.get("command"), dict), "invalid_file", 422)
        command = metadata["command"]
        ensure(not framed or command.get("kind") == "appearance.upload", "invalid_file", 422)
        ensure("content" not in command, "invalid_file", 422)
        command["content"] = body[offset:] if framed else await request.body()
        data = ModelUpload.model_validate(metadata)
        return await commit(request, actor, workshop_id, data)
    except (ValueError, ValidationError, binascii.Error, RecursionError):
        raise Problem(422, "invalid_file") from None
    except IntegrityError:
        raise Problem(409, "duplicate_record") from None


@router.post("/program-download")
async def program_download(request: Request, actor: Principal, workshop_id: str, data: Download) -> Response:
    event = await commit(request, actor, workshop_id, data)
    ensure(not event["replay"] and data.command._download is not None, "program_retry")
    return data.command._download
