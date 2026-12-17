from copy import deepcopy

from sqlalchemy import update

from minimom.contracts import contracts
from minimom.identity.tables import Membership
from minimom.modules import READS

BASE = "/api/v1/workshops/ws-7"
ORDERS = BASE + "/orders"
REFERENCE = dict(
    workshopId="ws-7",
    orderId="ord-26",
    versionId="version-5",
    resourceId="spec-9",
    modelVersionId="model-9",
    productId="product-6",
    packageId="pack-5",
    operationId="step-8",
    setupRevisionId="setup-4",
    manifestId="mf-6",
    taskId="task-17",
)


async def change_scope(app, **fields):
    async with app.state.database.transaction() as db:
        await db.execute(update(Membership).values(**fields))


async def test_every_read_has_a_contract_and_checks_login(visitor):
    c = contracts()
    document = await visitor.get("/openapi.json")
    assert document.status_code == 200
    spec = document.json()
    assert "SO-1216-01" not in document.text
    assert set(c.paths) == set(READS) | {"readMe"}
    for op, path in c.paths.items():
        method = spec["paths"]["/api/v1" + path]["get"]
        assert method["operationId"] == op and method["security"] == [{"session": []}]
        if op != "readMe":
            assert method["x-grant"] == READS[op].grant
        response = await visitor.get("/api/v1" + path.format(**REFERENCE))
        assert response.status_code == 401 and "item" not in response.json()


async def test_all_contracts_and_projection(client):
    c = contracts()
    snap = (await client.get(ORDERS)).json()["snapshotId"]
    for operation, template in c.paths.items():
        params = {
            "orderSummary": {"snapshotId": snap},
            "readSetupInput": {
                "purpose": "cam",
                "target": "cam-v1",
            },
        }.get(operation, {})
        result = await client.get("/api/v1" + template.format(**REFERENCE), params=params)
        assert result.status_code == 200, (operation, result.text)
        assert result.headers["cache-control"] == "no-store"
        c.validate(operation, result.json())
        assert "x-request-id" in result.headers
        if operation == "orderDetail":
            batch = result.json()["item"]["items"][0]["batches"][0]
            assert batch["available"] == 4 and batch["packageCode"] == "P005"
            assert set(batch["tasks"][0]) == set(c.schemas["BatchTask"]["properties"])
    assert (
        await client.get(
            BASE + "/setup-revisions/setup-4/manifest", params={"purpose": "nc-simulation", "target": "nc-v1"}
        )
    ).json()["item"]["id"] == "mf-6"


async def test_each_grant_and_workshop_is_enforced(preview, client):
    for operation in READS:
        path = "/api/v1" + contracts().paths[operation].format(**REFERENCE)
        assert (await client.get(path.replace("/ws-7/", "/ws-8/"))).status_code == 403
    await change_scope(preview, grants=["orders.read"])
    assert (await client.get(ORDERS)).status_code == 200
    for operation, rule in READS.items():
        if rule.grant == "orders.read":
            continue
        response = await client.get("/api/v1" + contracts().paths[operation].format(**REFERENCE))
        assert response.status_code == 403 and "B02" not in response.text
    assert (await client.get(ORDERS + "/ord-26", headers={"X-Role": "admin"})).status_code == 403


async def test_scope_applied_before_pagination_and_joins(preview, client):
    snap = (await client.get(ORDERS)).json()["snapshotId"]
    await change_scope(preview, station_ids=[])
    for name in ("stations", "tasks", "resources", "orders"):
        result = (await client.get(f"{BASE}/{name}")).json()
        assert result["items"] == [] and result["total"] == 0
    assert (await client.get(ORDERS + "/summary", params={"snapshotId": snap})).status_code == 409
    scope = (await client.get(ORDERS + "/summary", params={"snapshotId": result["snapshotId"]})).json()
    assert scope["customers"] == [] and not any(scope["counts"].values())
    for name in ("orders/ord-26", "manifests/mf-6", "tasks/task-17/resource-snapshots", "packages/pack-5"):
        assert (await client.get(f"{BASE}/{name}")).status_code == 404
    await change_scope(preview, station_ids=None)
    assert (await client.get(BASE + "/stations")).json()["total"] == 1


async def test_files_require_both_grant_and_id(preview, client):
    await change_scope(preview, file_ids=["file-7"])
    for suffix in ("packages/pack-5", "products/product-6/engineering", "manifests/mf-6"):
        result = (await client.get(BASE + "/" + suffix)).json()["item"]
        assert result["revisions"][0]["name"] == "端盖客户图.pdf"
        for revision in result["revisions"][1:]:
            assert revision["permitted"] is False
            assert not revision.keys() & {"fileId", "name", "sha256", "size"}
    assert (await client.get(BASE + "/versions/version-5")).json()["item"]["files"] == []
    await change_scope(preview, grants=["packages.read"], file_ids=["file-7", "file-8"])
    record = (await client.get(BASE + "/packages/pack-5")).json()["item"]
    assert not any(rev["permitted"] for rev in record["revisions"])
    assert record["batches"] == []


async def test_composite_ids_and_invalid_parameters(client):
    for suffix in (
        "resources/not-it/model-versions/model-9",
        "process-versions/wrong/operations/step-8/setups",
        "setup-revisions/setup-4/manifest?purpose=cam&target=nc-v1",
        "products/wrong/engineering",
    ):
        assert (await client.get(BASE + "/" + suffix)).status_code == 404
    for suffix in (
        "orders?sort=bad",
        "orders?stage=bad",
        "orders?limit=0",
        "orders?limit=101",
        "orders?limit=1&limit=2",
        "orders?workshopId=ws-7",
        "orders?role=admin",
        "orders?cursor=fake",
        "orders/summary",
        "setup-revisions/setup-4/manifest",
        "resources?purpose=other",
        "tasks?limit=-1",
        "stations?limit=3.2",
    ):
        assert (await client.get(BASE + "/" + suffix)).status_code == 422, suffix
    assert (await client.get(BASE + "/resources?type=gauge")).json()["items"] == []
    assert (await client.get(BASE + "/resources?purpose=cam&target=cam-v1")).json()["total"] == 1


async def test_snapshot_metrics_and_stable_paging(preview, client):
    records = preview.state.gateway.readers["orders"].examples["listOrders"]["items"]
    another = deepcopy(records[0])
    another.update(
        id="ord-27", orderNo="SO-1216-02", due="2026-12-10", risks=[{"code": "overdue", "label": "逾期"}]
    )
    records.append(another)
    args = dict(limit=1, stage="production", sort="due")
    page = (await client.get(ORDERS, params=args)).json()
    assert page["total"] == 2 and page["items"][0]["id"] == "ord-27"
    follow = dict(args, cursor=page["nextCursor"], snapshotId=page["snapshotId"])
    last = (await client.get(ORDERS, params=follow)).json()
    assert last["items"][0]["id"] == "ord-26" and last["nextCursor"] is None
    summary = (
        await client.get(
            ORDERS + "/summary", params={"snapshotId": page["snapshotId"], "stage": "production"}
        )
    ).json()
    assert summary["scopeCount"] == 2 and summary["counts"]["due"] == summary["counts"]["exception"] == 1
    assert (await client.get(ORDERS + "?state=exception")).json()["total"] == 1
    assert (await client.get(ORDERS + "?metric=due")).json()["items"][0]["id"] == "ord-27"
    for invalid in ({"stage": "delivered"}, {"cursor": "1.wrong"}, {"sort": "id"}, {"snapshotId": "old"}):
        assert (await client.get(ORDERS, params={**follow, **invalid})).status_code == 409


async def test_same_actor_file_permission_change_invalidates_scope_without_revealing_ids(preview, client):
    original = (await client.get("/api/v1/me")).json()
    headers = {"X-MiniMOM-Scope": original["scopeRevision"]}
    assert len(headers["X-MiniMOM-Scope"]) == 64
    assert (await client.get(BASE + "/packages/pack-5", headers=headers)).status_code == 200
    await change_scope(preview, file_ids=["file-3"])
    fresh = (await client.get("/api/v1/me")).json()
    assert original["grants"] == fresh["grants"]
    assert "file-3" not in str(fresh)
    assert original["scopeRevision"] != fresh["scopeRevision"]
    denied = await client.get(BASE + "/packages/pack-5", headers=headers)
    assert denied.status_code == 403 and denied.json()["error"]["code"] == "scope_changed"
    result = await client.get(BASE + "/packages/pack-5", headers={"X-MiniMOM-Scope": fresh["scopeRevision"]})
    assert result.status_code == 200 and "file-7" not in result.text
