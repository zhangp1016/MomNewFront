"""Immutable contract examples for the isolated loopback preview, never a production fallback."""

from copy import deepcopy

from sqlalchemy.ext.asyncio import AsyncSession

from ..contracts import contracts, load_specs
from ..db import Database
from ..errors import Problem
from ..identity.service import Actor
from ..identity.tables import Membership, Person, Workshop
from ..modules import GRANTS, Query
from ..order_queries import order_rows, visible
from ..paging import Pager
from ..reads import MATCH


def _hide_files(actor: Actor, item: dict) -> None:
    if "files" in item:
        item["files"] = [file for file in item["files"] if actor.can_view_file(file["id"])]
    for rev in item.get("revisions", []):
        if rev["permitted"] and not actor.can_view_file(rev["fileId"]):
            rev["permitted"] = False
            for key in ("name", "size", "fileId", "sha256"):
                rev.pop(key, None)


class Examples:
    def __init__(self):
        self.examples = {}
        for doc in load_specs():
            for route in doc["paths"].values():
                op = route["get"]
                self.examples[op["operationId"]] = op["responses"]["200"]["content"]["application/json"][
                    "example"
                ]
        user = self.examples["readMe"]
        self.workshop_id = user["workshop"]["id"]
        self.date = user["workshop"]["businessDate"]
        self.pager = Pager()

    async def seed(self, db: Database) -> str:
        if db.engine.url.database != ":memory:" or db.settings.environment != "local":
            raise RuntimeError("Preview requires an isolated in-memory database")
        user = self.examples["readMe"]
        shop = user["workshop"]
        async with db.transaction() as session:
            session.add(Workshop(id=shop["id"], name=shop["name"], timezone=shop["timeZone"]))
            session.add(Person(id=user["id"], name=user["name"]))
            await session.flush()
            member = Membership(
                person_id=user["id"],
                workshop_id=shop["id"],
                grants=sorted(GRANTS),
                station_ids=user["stationIds"],
                file_ids=["file-3", "file-7", "file-8"],
            )
            session.add(member)
            await session.flush()
            return member.id

    async def read(self, actor: Actor, query: Query, db: AsyncSession) -> dict:
        if actor.workshop_id != self.workshop_id:
            raise Problem(404, "not_found")
        op = query.operation
        response = self.examples[op]
        meta = {"workshopId": self.workshop_id, "asOf": response["asOf"]}
        if op in ("listOrders", "orderSummary"):
            return order_rows(actor, query, self.examples["listOrders"]["items"], meta, self.pager)
        if "items" in response:
            rows = response["items"]
            if op == "listStations":
                rows = [s for s in rows if actor.can_view_station(s["id"])]
            elif op == "listTasks":
                rows = [t for t in rows if actor.can_view_station(t["stationId"])]
            elif op == "readResources":
                rows = self.resources(actor, query, rows)
            return self.pager.page(actor, query, rows, meta)

        item = deepcopy(self.detail(query))
        # Each example belongs to the same cell. Do not reveal even indirect machine references.
        if op != "readProductFiles" and not actor.can_view_station(
            self.examples["readSetups"]["item"]["stationId"]
        ):
            raise Problem(404, "not_found")
        if op == "orderDetail":
            if not visible(actor, item):
                raise Problem(404, "not_found")
            task_keys = contracts().schemas["BatchTask"]["properties"]
            package = self.examples["readPackage"]["item"]
            for line in item["items"]:
                for batch in line["batches"]:
                    batch["tasks"] = [
                        {k: v for k, v in task.items() if k in task_keys} for task in batch["tasks"]
                    ]
                    if "packages.read" in actor.grants and any(
                        b["id"] == batch["id"] for b in package["batches"]
                    ):
                        batch.update(
                            packageId=package["id"], packageCode=package["code"], drawing=package["drawing"]
                        )
        if op == "readPackage" and "orders.detail" not in actor.grants:
            item["batches"] = []
        if op == "readProductFiles" and "packages.read" not in actor.grants:
            item["packages"] = []
        _hide_files(actor, item)
        return {**meta, "item": item}

    def detail(self, query: Query) -> dict:
        op = query.operation
        item = self.examples[op]["item"]
        if op in ("readSetupInput", "readArchive"):
            # The archived simulation and the CAM input are two distinct immutable references.
            choices = [self.examples[key]["item"] for key in ("readSetupInput", "readArchive")]
            for candidate in choices:
                if op == "readArchive" and candidate["id"] == query.path["manifestId"]:
                    return candidate
                if (
                    op == "readSetupInput"
                    and candidate["setupRevisionId"] == query.path["setupRevisionId"]
                    and all(candidate[key] == query.params[key] for key in ("purpose", "target"))
                ):
                    return candidate
            raise Problem(404, "not_found")
        if any(item[field] != query.path[name] for name, field in MATCH[op]):
            raise Problem(404, "not_found")
        return item

    @staticmethod
    def resources(actor: Actor, query: Query, rows: list[dict]) -> list[dict]:
        params = query.params
        result = []
        for row in rows:
            if "type" in params and params["type"] != row["type"]:
                continue
            allowed = [
                a for a in row["assets"] if not a.get("stationId") or actor.can_view_station(a["stationId"])
            ]
            if row["assets"] and not allowed:
                continue
            models = row.get("models", []) if "models.read" in actor.grants else []
            criteria = {key: params[key] for key in ("purpose", "target") if key in params}
            if criteria and not any(all(m.get(k) == v for k, v in criteria.items()) for m in models):
                continue
            result.append({**row, "assets": allowed, "models": models})
        return result
