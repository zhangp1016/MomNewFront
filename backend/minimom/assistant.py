"""Read-only tool budget, scope checks and minimal evidence for the optional intent planner."""

import asyncio
from collections.abc import Awaitable, Callable
from time import monotonic
from typing import Literal, Protocol

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .errors import Problem
from .identity.service import Actor
from .modules import READS
from .reads import Gateway

type Tool = Literal["listOrders", "orderDetail", "listTasks", "listStations"]
TOOLS: tuple[Tool, ...] = ("listOrders", "orderDetail", "listTasks", "listStations")


class Proposal(BaseModel):
    """Untrusted proposal, never a URL, a user identity, a grant list or a numeric business result."""

    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)
    operation: Tool
    order_id: str | None = Field(default=None, min_length=1, max_length=96)

    @model_validator(mode="after")
    def check_target(self):
        if (self.operation == "orderDetail") != (self.order_id is not None):
            raise ValueError("Only orderDetail requires an order_id")
        return self


class Planner(Protocol):
    """Optional adapter. Implementations must run outside the application trust boundary."""

    async def propose(self, question: str, *, allowed: tuple[Tool, ...], order_id: str | None) -> dict: ...


def _pick(record: dict, *keys: str) -> dict:
    return {k: record[k] for k in keys if k in record}


def evidence(operation: Tool, result: dict) -> dict:
    """Minimize the facts returned to the host. Do not include operator names or file metadata."""
    out = _pick(result, "workshopId", "asOf", "total")
    if operation == "orderDetail":
        item = result["item"]
        out["order"] = _pick(item, "id", "orderNo", "revision", "state", "due")
        amounts = ("id", "quantity", "good", "hold", "frozen", "released", "shipped", "available")
        out["lines"] = [
            {
                **_pick(line, *amounts, "productName"),
                "batches": [_pick(batch, *amounts, "batchNo", "drawing") for batch in line["batches"]],
            }
            for line in item["items"]
        ]
    else:
        columns = {
            "listOrders": ("id", "orderNo", "state", "stage", "due", "quantity", "good", "shipped"),
            "listTasks": (
                "id",
                "orderId",
                "orderNo",
                "batchNo",
                "stationId",
                "stationCode",
                "name",
                "state",
                "quantity",
                "done",
            ),
            "listStations": ("id", "code", "state", "quality", "capturedAt"),
        }
        out["items"] = [_pick(item, *columns[operation]) for item in result["items"]]
        out["hasMore"] = result["nextCursor"] is not None
    return out


class ReadRun:
    """One short-lived run per request. The host retains authentication and applies the deadline."""

    def __init__(self, gateway: Gateway, actor: Actor, resolve: Callable[[], Awaitable[Actor]]):
        self.gateway = gateway
        self._actor = actor
        self._resolve = resolve
        self.allowed = tuple(tool for tool in TOOLS if READS[tool].grant in actor.grants)
        self._remaining = 4
        self._end = monotonic() + 6

    async def read(self, proposal: dict) -> dict:
        if self._remaining <= 0 or monotonic() >= self._end:
            raise Problem(429, "read_budget_exhausted")
        self._remaining -= 1
        step = Proposal.model_validate(proposal)
        if step.operation not in self.allowed:
            raise Problem(403, "access_denied")
        async with asyncio.timeout(self._end - monotonic()):
            actor = await self._resolve()
            if actor != self._actor:
                raise Problem(403, "scope_changed")
            path = {"workshopId": actor.workshop_id}
            if step.order_id is not None:
                path["orderId"] = step.order_id
            params = {} if step.operation == "orderDetail" else {"limit": "12"}
            data = await self.gateway.execute(actor, step.operation, path, params)
            if await self._resolve() != actor:
                raise Problem(403, "scope_changed")
            return evidence(step.operation, data)
