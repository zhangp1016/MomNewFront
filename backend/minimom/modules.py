"""Approved read surface. A module can acquire a real adapter without changing the HTTP API."""

from dataclasses import dataclass
from typing import Protocol

from sqlalchemy.ext.asyncio import AsyncSession

from .identity.service import Actor


@dataclass(frozen=True)
class Operation:
    module: str
    grant: str


READS = {
    "listStations": Operation("workshop", "stations.read"),
    "listOrders": Operation("orders", "orders.read"),
    "orderSummary": Operation("orders", "orders.read"),
    "orderDetail": Operation("orders", "orders.detail"),
    "listProducts": Operation("products", "products.read"),
    "versionDetail": Operation("engineering", "versions.read"),
    "listTasks": Operation("execution", "tasks.read"),
    "readResources": Operation("resources", "resources.read"),
    "readModel": Operation("resources", "models.read"),
    "readProductFiles": Operation("engineering", "engineering.read"),
    "readPackage": Operation("engineering", "packages.read"),
    "readSetups": Operation("engineering", "setups.read"),
    "readSetupInput": Operation("engineering", "manifests.read"),
    "readArchive": Operation("engineering", "manifests.read"),
    "readUsage": Operation("execution", "snapshots.read"),
}
GRANTS = frozenset(operation.grant for operation in READS.values()) | {"documents.read"}
MODULES = frozenset(operation.module for operation in READS.values())


@dataclass(frozen=True)
class Query:
    operation: str
    path: dict[str, str]
    params: dict[str, str | int]


class Reader(Protocol):
    """Apply the actor's entire data scope before aggregates, paging and metadata projection."""

    async def read(self, actor: Actor, query: Query, db: AsyncSession) -> dict: ...
