"""One dispatch path for browser reads and future, explicitly scoped assistant tools."""

from collections.abc import Mapping
from typing import Any

from fastapi import APIRouter, Request

from .config import API
from .contracts import contracts
from .db import Database
from .errors import Problem
from .identity.api import Principal
from .identity.service import Actor
from .modules import MODULES, READS, Query, Reader

# (identity in the requested path, identity field on the returned item)
MATCH = {
    "orderDetail": (("orderId", "id"),),
    "versionDetail": (("versionId", "id"),),
    "readModel": (("modelVersionId", "id"), ("resourceId", "resourceId")),
    "readProductFiles": (("productId", "id"),),
    "readPackage": (("packageId", "id"),),
    "readSetups": (("operationId", "id"), ("versionId", "processVersionId")),
    "readSetupInput": (("setupRevisionId", "setupRevisionId"),),
    "readArchive": (("manifestId", "id"),),
    "readUsage": (("taskId", "id"),),
}


def _scope(actor: Actor, value: Any) -> None:
    """Fail closed on an adapter bug. Providers must filter *before* counting or joining."""
    if isinstance(value, list):
        for item in value:
            _scope(actor, item)
    if not isinstance(value, dict):
        return
    station = value.get("stationId")
    if station is not None and not actor.can_view_station(station):
        raise Problem(502, "invalid_scope")
    if any(not actor.can_view_station(item["id"]) for item in value.get("stations", [])):
        raise Problem(502, "invalid_scope")
    if value.get("permitted") and not actor.can_view_file(value["fileId"]):
        raise Problem(502, "invalid_scope")
    if any(not actor.can_view_file(item["id"]) for item in value.get("files", [])):
        raise Problem(502, "invalid_scope")
    for item in value.values():
        _scope(actor, item)


def check_result(actor: Actor, query: Query, data: dict) -> None:
    op = query.operation
    contracts().validate(op, data)
    if data["workshopId"] != actor.workshop_id:
        raise Problem(502, "invalid_scope")
    _scope(actor, data)
    if op == "listStations" and any(not actor.can_view_station(s["id"]) for s in data["items"]):
        raise Problem(502, "invalid_scope")
    for param, attr in MATCH.get(op, ()):
        if query.path[param] != data["item"][attr]:
            raise Problem(502, "invalid_reference")
    if op == "readSetupInput" and any(
        data["item"][key] != query.params[key] for key in ("purpose", "target")
    ):
        raise Problem(502, "invalid_reference")
    if query.params.get("snapshotId") and query.params["snapshotId"] != data["snapshotId"]:
        raise Problem(409, "snapshot_changed")
    if "items" in data:
        size = len(data["items"])
        if (
            size > data["total"]
            or size > query.params.get("limit", 36)
            or size != len({row["id"] for row in data["items"]})
            or (data["nextCursor"] is not None and not size)
        ):
            raise Problem(502, "invalid_page")


class Gateway:
    def __init__(self, db: Database, readers: Mapping[str, Reader]):
        if readers.keys() - MODULES:
            raise ValueError("Unknown read module")
        self.db = db
        self.readers = dict(readers)

    async def execute(
        self, actor: Actor, operation: str, path: dict[str, str], params: dict[str, str]
    ) -> dict:
        action = READS[operation]
        actor.require(action.grant, path.get("workshopId", ""))
        actor = actor.for_right(action.grant)
        query = contracts().query(operation, path, params)
        reader = self.readers.get(action.module)
        if reader is None:
            raise Problem(503, "module_not_connected")
        # Each adapter receives a fresh non-committing session. Mutations will have a separate boundary.
        async with self.db.sessions() as session:
            result = await reader.read(actor, query, session)
        check_result(actor, query, result)
        return result


def _endpoint(operation: str):
    async def endpoint(request: Request, actor: Principal) -> dict:
        params = request.query_params
        if len(params.multi_items()) != len(params):
            raise Problem(422, "duplicate_parameter")
        return await request.app.state.gateway.execute(actor, operation, request.path_params, dict(params))

    return endpoint


def routes() -> APIRouter:
    registry = APIRouter(prefix=API)
    for op, action in READS.items():
        registry.add_api_route(
            contracts().paths[op],
            _endpoint(op),
            methods=["GET"],
            name=op,
            operation_id=op,
            tags=[action.module],
        )
    return registry
