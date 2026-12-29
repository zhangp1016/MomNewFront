"""Explicit, per-version engineering releases. A software entry is never an identity."""

from typing import Annotated, Literal, get_args

from pydantic import Field
from sqlalchemy import delete, select

from .context import Action, iso
from .fields import Code, Id, Input, Name, ensure
from .tables import FileRevision, Manifest, ModelClient, ModelGrant, Resource, ResourceModel

Purpose = Literal["engineering", "cam", "nc-simulation"]
ResourceType = Literal["machine", "fixture", "toolAssembly", "material", "gauge"]
ENGINEERING = get_args(Purpose)
RIGHTS = {"workshop.edit", "resources.edit", "models.read", "documents.download"}


def manages_sharing(actor):
    return bool(actor.factory_wide and not actor.area_id and RIGHTS.issubset(actor.grants))


def check_admin(actor):
    ensure(manages_sharing(actor), "factory_required", 403)


class SaveClient(Action):
    right = "workshop.edit"
    kind: Literal["model.client"]
    id: Id | None = None
    code: Code
    name: Name
    access: Literal["query", "download"]
    active: bool = True

    async def execute(self, job):
        check_admin(job.actor)
        client = await job.get(ModelClient, self.id) if self.id else ModelClient(workshop_id=job.shop)
        cleared = False
        if self.id:
            ensure(self.code == client.code, "resource_identity")
            # Never silently promote a metadata reader to an original-file recipient.
            if not self.active or (self.access == "download" and client.access == "query"):
                await job.db.execute(delete(ModelGrant).where(ModelGrant.client_id == client.id))
                cleared = True
        client.code, client.name = self.code, self.name
        client.access, client.active = self.access, self.active
        await job.put(client)
        detail = "仅查询" if self.access == "query" else "查询与取件"
        return client.id, f"登记软件 {self.code} · {self.name} · {detail if self.active else '停用'}" + (
            " · 已清除原有发布范围" if cleared else ""
        )


class ReleaseModel(Action):
    right = "workshop.edit"
    kind: Literal["model.publish"]
    id: Id
    clientIds: Annotated[list[Id], Field(max_length=100)]
    confirmed: bool = False

    async def execute(self, job):
        check_admin(job.actor)
        model = await job.get(ResourceModel, self.id)
        spec = await job.get(Resource, model.resource_id)
        ensure(model.purpose in ENGINEERING, "engineering_only")
        ensure(job.actor.can_view_file(model.file_id), "not_found", 404)
        ensure(model.validation != "revoked" and spec.active, "inactive_model")
        selected = set(self.clientIds)
        ensure(len(selected) == len(self.clientIds), "invalid_query", 422)
        ensure(not selected or self.confirmed, "license_confirmation", 422)
        clients = {
            c.id: c.code
            for c in await job.db.scalars(
                select(ModelClient).where(ModelClient.workshop_id == job.shop, ModelClient.active)
            )
        }
        ensure(selected <= clients.keys(), "invalid_model_client")
        previous = set(
            await job.db.scalars(select(ModelGrant.client_id).where(ModelGrant.model_id == self.id))
        )
        ensure(previous != selected, "invalid_state")
        if previous - selected:
            await job.db.execute(
                delete(ModelGrant).where(
                    ModelGrant.model_id == self.id, ModelGrant.client_id.in_(previous - selected)
                )
            )
        for cid in selected - previous:
            job.db.add(
                ModelGrant(model_id=self.id, client_id=cid, revision=job.revision, actor=job.actor.name)
            )
        scope = "发布给 " + "、".join(sorted(clients[c] for c in selected)) if selected else "暂停对外提供"
        return self.id, f"工程模型 {spec.code} · {model.version} · {model.target} · {scope}"


async def sharing_info(book):
    """Administrative metadata only, outside the existing v1 resource/model response schema."""
    clients = sorted(await book.rows(ModelClient), key=lambda c: c.code)
    grants = {}
    rows = await book.db.scalars(
        select(ModelGrant)
        .join(ModelClient)
        .join(ResourceModel, ModelGrant.model_id == ResourceModel.id)
        .where(
            ModelClient.workshop_id == book.shop,
            ModelClient.active,
            ResourceModel.workshop_id == book.shop,
            ResourceModel.purpose.in_(ENGINEERING),
            ResourceModel.validation != "revoked",
        )
        .order_by(ModelClient.code)
    )
    for row in rows:
        model = book.models.get(row.model_id)
        if model and book.can_read_original(model.file_id) and book.resources[model.resource_id].active:
            grants.setdefault(row.model_id, []).append(
                {
                    "clientId": row.client_id,
                    "actor": row.actor,
                    "at": iso(row.recorded_at),
                    "revision": row.revision,
                }
            )
    return {
        "clients": [
            dict(id=c.id, code=c.code, name=c.name, access=c.access, active=c.active) for c in clients
        ],
        "grants": grants,
        "externalEnabled": False,
    }


class ModelQuery(Input):
    """Future read-only contract. The caller must supply the authenticated factory and client separately."""

    resourceId: Id | None = None
    resourceCode: Code | None = None
    resourceType: ResourceType | None = None
    purpose: Purpose | None = None
    target: Name | None = None
    modelVersionId: Id | None = None
    manifestId: Id | None = None
    limit: Annotated[int, Field(ge=1, le=100)] = 50
    offset: Annotated[int, Field(ge=0, le=1_000_000)] = 0


class ReleasedModel(Input):
    """The complete public projection. Deliberately omits internal links, file IDs and private notes."""

    resourceId: Id
    resourceCode: Code
    resourceType: ResourceType
    resourceName: Name
    modelVersionId: Id
    version: Code
    purpose: Purpose
    target: Name
    unit: Literal["mm", "m"]
    preferred: bool
    fileName: Annotated[str, Field(min_length=1, max_length=180)]
    size: Annotated[int, Field(ge=0)]
    sha256: Annotated[str, Field(pattern="^[0-9a-f]{64}$")]
    canDownload: bool


class QueryResult(Input):
    revision: int
    models: list[ReleasedModel]


class OriginalRequest(Input):
    """Retrieval is always by exact version, optionally constrained by an archived setup."""

    modelVersionId: Id
    manifestId: Id | None = None


class AccessPreview(Input):
    clientId: Id
    query: ModelQuery


class PreviewResult(QueryResult):
    externalEnabled: Literal[False]


async def resolve_versions(
    db, shop: str, client_id: str, query: ModelQuery, *, viewer=None
) -> list[ReleasedModel]:
    """Resolve only released engineering versions. Never return file IDs, bytes, or live URLs."""
    statement = (
        select(ResourceModel, Resource, FileRevision, ModelClient.access)
        .select_from(ModelGrant)
        .join(ModelClient, ModelGrant.client_id == ModelClient.id)
        .join(ResourceModel, ModelGrant.model_id == ResourceModel.id)
        .join(Resource, ResourceModel.resource_id == Resource.id)
        .join(FileRevision, FileRevision.id == ResourceModel.file_id)
        .where(
            ModelClient.workshop_id == shop,
            ModelClient.id == client_id,
            ModelClient.active,
            ResourceModel.workshop_id == shop,
            ResourceModel.purpose.in_(ENGINEERING),
            ResourceModel.validation != "revoked",
            Resource.workshop_id == shop,
            Resource.active,
            FileRevision.workshop_id == shop,
            FileRevision.kind == "model",
        )
    )
    if query.manifestId:
        snapshot = await db.scalar(
            select(Manifest).where(Manifest.workshop_id == shop, Manifest.id == query.manifestId)
        )
        if not snapshot:
            return []
        data = snapshot.payload
        required = {
            data["machine"]["modelVersionId"],
            data["stockVersionId"],
            *(t["assemblyVersionId"] for t in data["tools"]),
            *(f["modelVersionId"] for f in data["fixtures"]),
        }
        statement = statement.where(ResourceModel.id.in_(required))
    if query.resourceId:
        statement = statement.where(Resource.id == query.resourceId)
    if query.resourceType:
        statement = statement.where(Resource.kind == query.resourceType)
    if query.resourceCode:
        statement = statement.where(Resource.code == query.resourceCode)
    if query.modelVersionId:
        statement = statement.where(ResourceModel.id == query.modelVersionId)
    if query.target:
        statement = statement.where(ResourceModel.target == query.target)
    if query.purpose:
        statement = statement.where(ResourceModel.purpose == query.purpose)
    rows = await db.execute(
        statement.order_by(ResourceModel.preferred.desc(), FileRevision.created_at.desc(), ResourceModel.id)
        .offset(query.offset)
        .limit(query.limit)
    )
    return [
        ReleasedModel(
            resourceId=spec.id,
            resourceCode=spec.code,
            resourceType=spec.kind,
            resourceName=spec.name,
            purpose=m.purpose,
            target=m.target,
            modelVersionId=m.id,
            version=m.version,
            unit=m.unit,
            preferred=m.preferred,
            fileName=file.name,
            size=file.size,
            sha256=file.sha256,
            canDownload=access == "download",
        )
        for m, spec, file, access in rows
        if viewer is None or viewer.can_view_file(file.id)
    ]


async def resolve_original(db, shop: str, client_id: str, request: OriginalRequest) -> ReleasedModel | None:
    """P2 preflight only. Use the authenticated client, never a caller-supplied software ID.

    Recheck the same release at retrieval time. No route, credentials, file token, or stream
    is created here. The result is informational and must never function as a capability.
    """
    query = ModelQuery(**request.model_dump(), limit=1)
    candidates = await resolve_versions(db, shop, client_id, query)
    return candidates[0] if candidates and candidates[0].canDownload else None
