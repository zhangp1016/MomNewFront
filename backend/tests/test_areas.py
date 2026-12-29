"""V0.81–86 factory collaboration tests use only disposable databases."""

import asyncio

import pytest
from test_factory import BASE, SECRET, SHOP, STAFF, STATION, checked, http, me, workspace, write
from test_factory import site as site


async def login(client, login, area=None):
    client.headers.pop("X-MiniMOM-Scope", None)
    await checked(
        client.post(BASE + "/account/login", json={"login": login, "password": SECRET, "terminalArea": area}),
        204,
    )
    return await me(client)


async def choose(client, area):
    await checked(client.post(BASE + "/account/scope", json={"areaId": area}), 204)
    return await me(client)


async def two_shops(admin):
    initial = await workspace(admin)
    assert not initial["factory"]["multi"]
    first = initial["areas"][0]["id"]
    second = await write(admin, "area.save", code="B", name="二号铣削车间")
    station = await write(admin, "station.save", **STATION, areaId=first)
    other = await write(admin, "station.save", **{**STATION, "code": "CNC-02"}, areaId=second)
    return first, second, station, other


async def test_two_sessions_disjoint_roles_and_stale_page(site):
    app, admin = site
    a, b, s, t = await two_shops(admin)
    fields = {k: v for k, v in STAFF.items() if k not in {"roles", "stationIds"}}
    areas = [
        {"areaId": a, "roles": ["lead", "operator"], "stationIds": None},
        {"areaId": b, "roles": ["operator"], "stationIds": [t]},
    ]
    person = await write(admin, "person.save", **fields, assignments=areas)
    await write(admin, "station.assign", id=t, personId=person)
    assert (
        await write(
            admin, "person.save", expected=403, **fields, assignments=[{**areas[0], "stationIds": [t]}]
        )
        == "station_denied"
    )
    await write(admin, "person.save", expected=409, **{**STAFF, "login": "G001", "code": "dup"})
    await write(admin, "station.save", expected=422, **{**STATION, "code": "X"})
    async with http(app) as left, http(app) as right:
        old = await login(left, "g001", a)
        assert "tasks.assign" in old["grants"] and old["stationIds"] == [s]
        user = await login(right, "zhang", b)
        assert "tasks.assign" not in user["grants"] and user["stationIds"] == [t]
        assert (await workspace(right))["stations"][0]["ownerId"] == person
        assert set((await workspace(left))["operators"][0]["stationIds"]) == {s}
        assert len((await workspace(left))["areas"]) == 2
        await write(left, "station.save", **{**STATION, "id": t}, expected=403)
        for denied in [None, "fake"]:
            await checked(left.post(BASE + "/account/scope", json={"areaId": denied}), 403)
        await choose(left, b)
        latest = left.headers["X-MiniMOM-Scope"]
        await checked(left.get(SHOP + "/workspace", headers={"X-MiniMOM-Scope": old["scopeRevision"]}), 403)
        assert latest != old["scopeRevision"]
        await write(left, "station.template", expected=403)
        await choose(right, a)
        assert (await workspace(left))["factory"]["areaId"] == b
        assert (await workspace(right))["factory"]["areaId"] == a
        await login(right, "zhang", "unauthorized-terminal")
        assert (await workspace(right))["factory"]["areaId"] == a
        await write(admin, "person.save", id=person, **fields, assignments=areas[:1])
        await checked(right.get(BASE + "/me"), 401)
        await checked(left.get(BASE + "/me"), 401)
        assert (await login(left, "g001", b))["stationIds"] == [s]
        assert len((await workspace(left))["areas"]) == 1
        assert next(i for i in (await workspace(admin))["stations"] if i["id"] == t)["ownerId"] is None
        await checked(left.post(BASE + "/account/scope", json={"areaId": b}), 403)


async def test_authorized_workspace_combines_views_without_combining_powers(site):
    app, admin = site
    a, b, q, _, order = await workflow(admin)
    assignments = [
        {"areaId": a, "roles": ["lead"], "stationIds": None},
        {"areaId": b, "roles": ["operator"], "stationIds": None},
        {"areaId": q, "roles": ["keeper"], "stationIds": None},
    ]
    await write(
        admin,
        "person.save",
        code="S2",
        login="mixed",
        name="范师傅",
        password=SECRET,
        assignments=assignments,
    )
    async with http(app) as staff, http(app) as worker:
        person = await login(staff, "mixed")
        data = await workspace(staff)
        factory = data["factory"]
        assert factory["areaId"] is None and not factory["factoryWide"]
        segment = {item["areaId"]: item for item in factory["areaAccess"]}
        assert set(segment) == {a, b, q}
        assert "tasks.assign" in segment[a]["grants"] and "tasks.assign" not in segment[b]["grants"]
        assert "tasks.report" in segment[b]["grants"] and "tasks.report" not in segment[a]["grants"]
        assert len(person["stationIds"]) == len(data["stations"]) == 3
        assert "订单客户保密" not in str(data) and not data["orders"]
        assert not data["versions"]
        tasks = {t["areaId"]: t for t in data["tasks"]}
        assert set(tasks) == {a, b}
        # One person leads A, reports work in B and only manages inventory in Q.
        ids = [t["id"] for t in (await workspace(admin))["tasks"]]
        assert len(ids) == 3
        previews = await checked(
            staff.post(
                SHOP + "/operations/task-previews",
                json={"taskIds": ids, "revision": data["revision"]},
            )
        )
        assert previews["tasks"] == {tasks[a]["id"]: {"code": "P1"}, tasks[b]["id"]: {}}
        assert not previews["images"]
        board = await checked(staff.get(SHOP + "/wallboard"))
        assert {item["id"] for item in board["areas"]} == {a, b} and board["delivery"] is None
        await checked(staff.get(SHOP + "/wallboard", params={"areaId": q}), 403)
        assert not any(tasks[b]["stationId"] in p["stationIds"] for p in data["operators"])
        assert (
            await write(staff, "task.assign", id=tasks[b]["id"], personId=person["id"], expected=403)
            == "station_denied"
        )
        assert (
            await write(staff, "task.act", id=tasks[a]["id"], action="claim", expected=403) == "access_denied"
        )
        other = await login(worker, "worker")
        await write(staff, "task.assign", id=tasks[a]["id"], personId=other["id"])
        await write(worker, "task.act", id=tasks[a]["id"], action="claim")
        await write(worker, "task.report", id=tasks[a]["id"], quantity=20)
        move = (await workspace(staff))["transfers"][0]
        assert move["sourceTaskId"] == tasks[a]["id"] and move["targetTaskId"] == tasks[b]["id"]
        await write(staff, "task.act", id=tasks[b]["id"], action="claim", received=20)
        assert (
            next(t for t in (await workspace(staff))["tasks"] if t["areaId"] == b)["operatorId"]
            == person["id"]
        )
        assert (await workspace(admin))["orders"][0]["id"] == order
        # A legacy single-area session can return to the account's combined grants, never other workshops.
        await choose(worker, b)
        assert len((await workspace(worker))["tasks"]) == 1
        await checked(worker.post(BASE + "/account/scope", json={"authorized": True, "areaId": None}), 204)
        await me(worker)
        assert {t["areaId"] for t in (await workspace(worker))["tasks"]} == {a, b}
        await checked(worker.post(BASE + "/account/scope", json={"authorized": True, "areaId": q}), 403)


async def test_multi_area_technical_and_inventory_access(site):
    app, admin = site
    a, b, q, _, order = await workflow(admin)
    fields = dict(code="T4", login="method", name="李工", password=SECRET)
    grants = [{"areaId": area, "roles": ["lead", "technician"], "stationIds": None} for area in [a, b, q]]
    await write(admin, "person.save", **fields, assignments=grants)
    async with http(app) as tech:
        await login(tech, "method")
        data = await workspace(tech)
        assert [o["id"] for o in data["orders"]] == [order]
        assert len(data["versions"]) == 1 and len(data["versions"][0]["operations"]) == 3
        catalog = await checked(tech.get(SHOP + "/product-catalog", params={"q": "联轴器"}))
        assert catalog["total"] == 1
        assert len((await workspace(tech))["tasks"]) == 3
        resource = await write(admin, "resource.save", code="KEPT", type="fixture", name="夹具", unit="件")
        asset = dict(location="料架", source="外购", resourceId=resource)
        await write(tech, "asset.save", code="A1", areaId=a, **asset)
        await write(tech, "asset.save", code="B1", areaId=b, **asset)
        shared = await write(admin, "asset.save", code="ALL", areaId=None, **asset)
        assert {x["code"] for x in (await workspace(tech))["resources"][0]["assets"]} == {"A1", "B1", "ALL"}
        await write(tech, "asset.save", code="ALL", id=shared, areaId=a, expected=403, **asset)
        await write(tech, "asset.save", code="WIDE", areaId=None, expected=403, **asset)
        file_id = await write(
            tech,
            "file.upload",
            productId=data["products"][0]["id"],
            type="drawing",
            name="联轴器图纸.pdf",
            version="B",
            content="QUJD",
        )
        await me(tech)
        assert (await tech.get(SHOP + "/files/" + file_id)).content == b"ABC"


async def test_area_lifecycle_and_layout(site):
    app, admin = site
    a = (await workspace(admin))["areas"][0]["id"]
    await write(admin, "area.status", id=a, action="disable", expected=409)
    await write(admin, "factory.save", name="星河精工", handoffMode="strict")
    assert (await checked(admin.get(BASE + "/access")))["factoryName"] == "星河精工"
    b = await write(admin, "area.save", name="共享质检室", code="QA", type="quality")
    await write(admin, "area.status", id=b, action="disable")
    await checked(admin.post(BASE + "/account/scope", json={"areaId": b}), 403)
    await write(admin, "area.status", id=b, action="enable")
    async with http(app) as second:
        await login(second, "admin", a)
        await write(admin, "area.status", id=b, action="delete")
        assert "people.manage" in (await me(second))["grants"]
        assert not (await workspace(second))["factory"]["multi"]
    await write(admin, "station.template")
    b = await write(admin, "area.save", name="车铣车间", code="B")
    await write(admin, "station.template", areaId=b)
    assert len((await workspace(admin))["stations"]) == 12
    await write(admin, "area.status", id=b, action="disable", expected=409)
    identity = await choose(admin, b)
    assert "people.manage" not in identity["grants"]
    state = await workspace(admin)
    assert len(state["stations"]) == 6 and all(s["areaId"] == b for s in state["stations"])
    assert "people" not in state
    await choose(admin, None)
    assert len((await workspace(admin))["stations"]) == 12


async def workflow(admin, *, include_images=False):
    a, b, s, t = await two_shops(admin)
    q = await write(admin, "area.save", name="共享质检室", code="QC", type="quality")
    qc = await write(admin, "station.save", areaId=q, code="QC-01", name="终检", type="qc", x=0, z=0, angle=0)
    await write(
        admin,
        "person.save",
        code="W1",
        login="worker",
        name="陈师傅",
        password=SECRET,
        assignments=[
            {"areaId": area, "roles": ["operator"], "stationIds": [station]}
            for area, station in [(a, s), (b, t)]
        ],
    )
    inspector = await write(
        admin,
        "person.save",
        code="Q1",
        login="inspector",
        name="刘工",
        password=SECRET,
        assignments=[{"areaId": q, "roles": ["quality"], "stationIds": None}],
    )
    await write(admin, "station.assign", id=qc, personId=inspector)
    await write(admin, "station.assign", id=s, personId=inspector, expected=409)
    p = await write(
        admin,
        "product.save",
        name="联轴器",
        code="P1",
        material="钢",
        category="机加",
        drawingNo="D",
        customer="客户",
    )
    images = []
    if include_images:
        import base64
        import io

        from PIL import Image

        for revision, color in [("A", "grey"), ("B", "blue")]:
            stream = io.BytesIO()
            Image.new("RGB", (48, 32), color).save(stream, "PNG")
            images.append(
                await write(
                    admin,
                    "file.upload",
                    productId=p,
                    type="image",
                    version=revision,
                    name="联轴器.png",
                    content=base64.b64encode(stream.getvalue()).decode(),
                )
            )
            await me(admin)
    v = await write(
        admin,
        "version.save",
        productId=p,
        version="V1",
        drawing="A",
        fileIds=images,
        operations=[
            {"name": name, "stationId": sid} for sid, name in [(s, "粗车"), (t, "精铣"), (qc, "终检")]
        ],
    )
    for action in ("submit", "approve", "publish"):
        await write(admin, "version.decide", action=action, id=v)
    order = await write(
        admin,
        "order.create",
        number="MO-01",
        customer="订单客户保密",
        due="2030-01-01",
        note="不可见备注",
        items=[{"productId": p, "quantity": 20}],
    )
    line = (await workspace(admin))["orders"][0]["items"][0]
    batch = await write(
        admin, "batch.dispatch", lineId=line["id"], versionId=v, number="LOT-001", quantity=20
    )
    return a, b, q, batch, order


async def test_task_previews_follow_task_file_access_and_lot_drawing(site):
    app, admin = site
    a, b, q, _, _ = await workflow(admin, include_images=True)
    path = SHOP + "/operations/task-previews"
    data = await workspace(admin)
    tasks = {t["areaId"]: t["id"] for t in data["tasks"]}
    query = {"taskIds": list(tasks.values()), "revision": data["revision"]}
    page = await checked(admin.post(path, json=query))
    assert len(page["images"]) == 1
    fid = next(iter(page["images"]))
    assert all(row == {"code": "P1", "image": fid} for row in page["tasks"].values())
    assert len(page["tasks"]) == 3
    assert next(f["version"] for f in data["tasks"][0]["files"] if f["id"] == fid) == "A"
    await checked(admin.post(path, json={**query, "taskIds": [tasks[a]] * 2}), 422)
    await checked(admin.post(path, json={**query, "taskIds": [str(i) for i in range(101)]}), 422)
    async with http(app) as worker:
        await login(worker, "worker")
        # No assignment yet, and the shared inspection station is outside the account.
        before = await checked(worker.post(path, json=query))
        assert before["tasks"] == {tasks[a]: {}, tasks[b]: {}} and not before["images"]
        await write(worker, "task.act", id=tasks[a], action="claim")
        await me(worker)
        await checked(worker.post(path, json=query), 409)
        query["revision"] = (await workspace(worker))["revision"]
        current = await checked(worker.post(path, json=query))
        assert current["tasks"] == {tasks[a]: {"image": fid}, tasks[b]: {}}
        assert current["images"] == page["images"]
        await write(worker, "task.report", id=tasks[a], quantity=20)
        await me(worker)
        query["revision"] = (await workspace(worker))["revision"]
        done = await checked(worker.post(path, json=query))
        assert not done["images"] and tasks[q] not in done["tasks"]
    async with http(app) as inspector:
        await login(inspector, "inspector")
        local = await checked(inspector.post(path, json=query))
        assert local["tasks"] == {tasks[q]: {"code": "P1", "image": fid}}


async def cross_workshop_flow(app, admin):
    a, b, q, batch, order = await workflow(admin)
    await write(admin, "factory.save", name="长河精工", handoffMode="strict")
    async with http(app) as first, http(app) as second, http(app) as inspector:
        await login(first, "w1", a)
        await login(second, "worker", b)
        await login(inspector, "Q1")
        first_id = (await workspace(first))["tasks"][0]["id"]
        second_id = (await workspace(second))["tasks"][0]["id"]
        last = (await workspace(inspector))["tasks"][0]["id"]
        await write(first, "task.act", id=first_id, action="claim")
        await write(first, "task.report", id=first_id, quantity=12)
        assert (await workspace(admin))["transfers"] == []
        await write(first, "task.report", id=first_id, quantity=8)
        x = (await workspace(first))["transfers"][0]
        assert x["state"] == "pending" and not x["targetTaskId"] and x["quantity"] == 20
        assert (await workspace(inspector))["transfers"] == []
        await write(second, "task.act", id=second_id, action="claim", expected=409)
        await write(second, "handoff.act", action="send", quantity=20, id=x["id"], expected=403)
        await write(first, "handoff.act", action="send", quantity=19, id=x["id"], expected=409)
        await write(first, "handoff.act", action="send", quantity=20, id=x["id"])
        await write(first, "handoff.act", action="receive", quantity=20, id=x["id"], expected=403)
        await write(second, "handoff.act", action="receive", quantity=18, id=x["id"], expected=422)
        await write(second, "handoff.act", action="receive", quantity=18, id=x["id"], note="少两件")
        assert (await workspace(second))["transfers"][0]["state"] == "discrepancy"
        await write(second, "task.act", action="claim", id=second_id, expected=409)
        await write(second, "handoff.act", action="receive", quantity=20, id=x["id"], expected=409)
        await write(first, "handoff.act", action="resolve", quantity=20, id=x["id"], expected=422)
        await write(first, "handoff.act", action="resolve", quantity=20, id=x["id"], note="已补齐并双人清点")
        await write(admin, "factory.save", name="长河精工", handoffMode="simple")
        assert (await workspace(second))["transfers"][0]["mode"] == "strict"
        await write(second, "task.act", action="claim", id=second_id, received=20, expected=409)
        nonce = "receive-only-once"
        revision = (await workspace(second))["revision"]
        received = await asyncio.gather(
            *(
                write(
                    second,
                    "handoff.act",
                    action="receive",
                    quantity=20,
                    id=x["id"],
                    nonce=nonce,
                    revision=revision,
                )
                for _ in range(2)
            )
        )
        assert received == [x["id"], x["id"]]
        assert (await workspace(second))["revision"] == revision + 1
        await write(second, "handoff.act", action="receive", quantity=20, id=x["id"], expected=409)
        await write(second, "task.act", action="claim", id=second_id)
        await write(second, "task.report", quantity=20, id=second_id)
        state = await workspace(inspector)
        assert state["orders"] == [] and "订单客户保密" not in str(state) and "不可见备注" not in str(state)
        assert len(state["transfers"]) == 1 and state["transfers"][0]["state"] == "transit"
        await checked(inspector.get(SHOP + "/orders/" + order), 404)
        await write(second, "batch.decide", action="pass", id=batch, quantity=20, expected=403)
        await write(inspector, "task.act", action="claim", id=last, expected=409)
        await write(inspector, "task.act", action="claim", id=last, received=20, note="两盘各十件")
        assert (await workspace(inspector))["transfers"][0]["events"][-1]["note"] == "两盘各十件"
        await write(inspector, "task.report", id=last, quantity=20)
        assert (await workspace(inspector))["inspections"][0]["batch"]["hold"] == 20
        for action in ("pass", "release"):
            await write(inspector, "batch.decide", action=action, id=batch, quantity=20)
        await write(inspector, "batch.decide", action="ship", id=batch, quantity=20, expected=403)
        await write(admin, "batch.decide", action="ship", id=batch, quantity=20)
        final = await workspace(admin)
        assert len(final["orders"]) == 1 and final["orders"][0]["stage"] == "delivered"
        assert final["orders"][0]["shipped"] == 20
        assert [t["state"] for t in final["transfers"]] == ["received", "received"]
        assert [e["action"] for e in final["transfers"][1]["events"]] == [
            "created",
            "send",
            "difference",
            "resolve",
            "receive",
        ]
        assert final["transfers"][0]["events"][-1]["actor"] == "刘工"
        assert final["transfers"][1]["events"][2]["quantity"] == 18
        board = await checked(admin.get(SHOP + "/wallboard"))
        assert board["delivery"] == {"open": 0, "overdue": 0, "today": 0} and not board["transfers"]
        # Two machining steps and final inspection, 20 per step, one shipment of 20.
        assert len(board["output"]) == 7 and sum(d["reported"] for d in board["output"]) == 60


async def test_batch_handoffs_and_inspection(site):
    await cross_workshop_flow(*site)


async def test_area_stock_and_shared_store(site):
    app, admin = site
    a, b, s, t = await two_shops(admin)
    spec = await write(admin, "resource.save", type="material", name="铝材", code="AL01", unit="件")
    fields = dict(resourceId=spec, location="料架", source="外购")
    asset = await write(admin, "asset.save", code="local", areaId=a, quantity=10, **fields)
    await write(admin, "asset.save", code="shared", quantity=12, **fields)
    await write(admin, "asset.save", code="invalid", stationId=s, areaId=b, expected=409, **fields)
    await choose(admin, b)
    assets = (await workspace(admin))["resources"][0]["assets"]
    assert len(assets) == 1 and assets[0]["code"] == "shared"
    await write(admin, "asset.save", id=asset, code="local", areaId=b, **fields, expected=403)
    await choose(admin, None)
    await write(admin, "asset.save", id=asset, code="local", areaId=b, **fields)
    await choose(admin, b)
    assert len((await workspace(admin))["resources"][0]["assets"]) == 2


async def test_private_documents_follow_area_and_role(site):
    app, admin = site
    a, b, s, t = await two_shops(admin)
    product = await write(
        admin,
        "product.save",
        name="轴套",
        code="S-01",
        material="钢",
        category="机加",
        drawingNo="D01",
        customer="机械厂",
    )
    fields = {k: v for k, v in STAFF.items() if k not in {"roles", "stationIds"}}
    await write(
        admin,
        "person.save",
        **fields,
        assignments=[{"areaId": area, "roles": ["technician"], "stationIds": None} for area in (a, b)],
    )
    await choose(admin, a)
    file_id = await write(
        admin,
        "file.upload",
        productId=product,
        type="drawing",
        name="仅车削图纸.pdf",
        version="A",
        content="QUJD",
    )
    async with http(app) as engineer:
        await login(engineer, "zhang", a)
        assert (await engineer.get(SHOP + "/files/" + file_id)).content == b"ABC"
        assert file_id in str((await workspace(engineer))["products"])
        await choose(engineer, b)
        await checked(engineer.get(SHOP + "/files/" + file_id), 404)
        assert "仅车削图纸" not in str(await workspace(engineer))


async def test_sqlite_migration_rolls_back_ddl_on_error(site, monkeypatch):
    from sqlalchemy import inspect

    from minimom import db

    database = site[0].state.database

    def fail(conn, settings):
        conn.exec_driver_sql("CREATE TABLE probe_failure(id INTEGER)")
        raise RuntimeError("simulated migration failure")

    monkeypatch.setattr(db, "upgrade", fail)
    with pytest.raises(RuntimeError, match="simulated migration failure"):
        await database.migrate()
    async with database.engine.connect() as connection:
        assert not await connection.run_sync(lambda conn: inspect(conn).has_table("probe_failure"))
    assert await database.ready()


def postgres_url(key):
    import os

    from sqlalchemy.engine import make_url

    if not os.getenv(key):
        pytest.skip("requires its own temporary PostgreSQL database")
    url = make_url(os.environ[key])
    assert url.drivername == "postgresql+asyncpg" and (url.database or "").startswith("minimom_test_")
    assert not url.host or url.host in {"localhost", "127.0.0.1"}
    assert "host" not in url.query or str(url.query["host"]).startswith("/")
    return url.render_as_string(hide_password=False)


@pytest.mark.parametrize("postgres", [False, True], ids=["sqlite", "postgres"])
async def test_old_workspaces_remain_separate_with_colliding_accounts(tmp_path, postgres):
    from alembic import command
    from pydantic import SecretStr
    from sqlalchemy import text

    from minimom.app import create_app
    from minimom.config import Settings
    from minimom.db import migrations
    from minimom.factory.accounts import encode
    from minimom.snapshot import SnapshotError, snapshot

    url = (
        postgres_url("MINIMOM_TEST_MIGRATION_URL")
        if postgres
        else f"sqlite+aiosqlite:///{tmp_path / 'old.db'}"
    )
    cfg = Settings(
        environment="local",
        serve_ui=False,
        public_origin="http://localhost:8100",
        database_url=SecretStr(url),
    )
    app = create_app(cfg)

    def old(connection):
        opts = migrations(cfg)
        opts.attributes["connection"] = connection
        command.upgrade(opts, "0003_inspection")

    async with app.router.lifespan_context(app), http(app) as browser:
        db = app.state.database
        hashed = await encode(SecretStr(SECRET))
        async with db.engine.begin() as c:
            await c.run_sync(old)
            for root in ("main", "branch"):
                for sql in [
                    "INSERT INTO workshops (id,name,timezone,active) VALUES (:id,:id,'Asia/Shanghai',TRUE)",
                    "INSERT INTO workspaces (workshop_id,revision) VALUES (:id,42)",
                    "INSERT INTO people (id,name,active) VALUES (:id,:id,TRUE)",
                    """INSERT INTO memberships (id,person_id,workshop_id,grants,station_ids,active,file_ids)
                    VALUES (:id,:id,:id,'["stations.read"]',NULL,TRUE,'[]')""",
                    """INSERT INTO accounts
                    (id,workshop_id,membership_id,code,login,password_hash,roles,failures,retry_at)
                    VALUES (:id,:id,:id,'E1','user',:hashed,'["operator"]',0,0)""",
                    """INSERT INTO stations (id,workshop_id,code,name,kind,x,z,angle,active)
                    VALUES (:id,:id,'CNC-01',:id,'mill',-3,4,20,TRUE)""",
                ]:
                    await c.execute(text(sql), {"id": root, "hashed": hashed})
        if not postgres:
            with pytest.raises(SnapshotError):
                snapshot(db, tmp_path / "v080.db")
            assert "0003_inspection" in snapshot(db, tmp_path / "v080.db", from_v080=True)
        await db.migrate()
        await db.migrate()
        if not postgres:
            with pytest.raises(SnapshotError):
                snapshot(db, tmp_path / "fail.db", from_v080=True)
            assert not (tmp_path / "fail.db").exists()
        assert (await checked(browser.get(BASE + "/access")))["needsFactory"]
        payload = {"login": "user", "password": SECRET}
        await checked(browser.post(BASE + "/account/login", json=payload), 401)
        await checked(browser.post(BASE + "/account/login", json={**payload, "workshop": "main"}), 204)
        assert (await me(browser))["grants"] == ["stations.read"]
        state = await workspace(browser)
        assert state["revision"] == 42 and state["stations"][0]["id"] == "main"
        assert state["stations"][0]["x"] == -3 and state["stations"][0]["areaId"] == state["areas"][0]["id"]
        assert len(state["areas"]) == 1 and not state["factory"]["factoryWide"]
        await checked(browser.get(BASE + "/workshops/branch/workspace"), 403)
        async with db.engine.begin() as c:
            await c.execute(
                text("""INSERT INTO workshop_areas (id,factory_id,name,code,kind,active)
                VALUES ('other','main','other','other','machining',TRUE)""")
            )
        await me(browser)
        assert len((await workspace(browser))["areas"]) == 1
        await checked(browser.post(BASE + "/account/scope", json={"areaId": "other"}), 403)


async def test_areas_postgres():
    from pydantic import SecretStr
    from test_factory import setup

    from minimom.app import create_app
    from minimom.config import Settings

    app = create_app(
        Settings(
            environment="local",
            serve_ui=False,
            public_origin="http://localhost:8100",
            database_url=SecretStr(postgres_url("MINIMOM_TEST_AREAS_URL")),
        )
    )
    async with app.router.lifespan_context(app), http(app) as admin:
        await app.state.database.migrate()
        await setup(admin)
        await cross_workshop_flow(app, admin)
