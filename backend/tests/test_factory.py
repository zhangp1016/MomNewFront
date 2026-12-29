"""Run the production routes with either a new local SQLite file or a throwaway PostgreSQL DB."""

import asyncio
import os
import sqlite3
from argparse import Namespace
from contextlib import AsyncExitStack, closing
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr
from sqlalchemy.engine import make_url

from minimom.__main__ import administer
from minimom.app import create_app
from minimom.config import Settings
from minimom.errors import Problem
from minimom.identity.tables import Membership, Person, Workshop
from minimom.snapshot import SnapshotError, snapshot

BASE = "/api/v1"
SHOP = BASE + "/workshops/main"
SECRET = "fixture-" + uuid4().hex
ADMIN = {"workshop": "main", "login": "admin", "password": SECRET}
STAFF = {
    "code": "G001",
    "login": "zhang",
    "name": "张师傅",
    "password": SECRET,
    "roles": ["operator", "quality"],
    "stationIds": [],
}
STATION = {"name": "立式加工中心", "code": "CNC-01", "type": "mill", "x": -6, "z": 0, "angle": 20}


def http(app):
    origin = app.state.settings.public_origin
    return AsyncClient(transport=ASGITransport(app=app), base_url=origin, headers={"Origin": origin})


async def checked(response, expected=200):
    result = await response
    assert result.status_code == expected, (result.status_code, result.text[:450])
    return result.json() if result.content else None


async def me(client):
    client.headers.pop("X-MiniMOM-Scope", None)
    info = await checked(client.get(BASE + "/me"))
    client.headers["X-MiniMOM-Scope"] = info["scopeRevision"]
    return info


async def workspace(client):
    return await checked(client.get(SHOP + "/workspace"))


async def write(client, kind, *, expected=200, nonce=None, revision=None, **fields):
    if revision is None:
        revision = (await workspace(client))["revision"]
    payload = {"revision": revision, "nonce": nonce or uuid4().hex, "command": {"kind": kind, **fields}}
    path = "/uploads" if kind.endswith(".upload") else "/commands"
    result = await checked(client.post(SHOP + path, json=payload), expected)
    return result["id"] if expected == 200 else result["error"]["code"]


async def setup(client):
    await checked(
        client.post(BASE + "/account/setup", json={**ADMIN, "name": "精加工车间", "manager": "管理员"}), 204
    )
    return await me(client)


@pytest.fixture
async def site(tmp_path):
    cfg = Settings(
        environment="local",
        public_origin="http://localhost:8100",
        database_url=SecretStr(f"sqlite+aiosqlite:///{tmp_path / 'business.db'}"),
        serve_ui=False,
    )
    app = create_app(cfg)
    async with app.router.lifespan_context(app):
        await app.state.database.migrate()
        async with http(app) as admin:
            await setup(admin)
            yield app, admin


async def test_roles_scopes_revoke_and_restart(site):
    app, admin = site
    assert not (await checked(admin.get(BASE + "/access")))["setup"]
    await checked(admin.post(BASE + "/account/setup", json={**ADMIN, "name": "测试", "manager": "经理"}), 403)
    assert (await checked(admin.get(BASE + "/capabilities")))["businessWrites"]
    station = await write(admin, "station.save", **STATION)
    await write(admin, "station.save", **{**STATION, "code": "CNC-02", "x": 6})
    pid = await write(admin, "person.save", **STAFF)
    async with http(app) as worker:
        auth = {"workshop": "main", "login": STAFF["login"], "password": SECRET}
        await checked(worker.post(BASE + "/account/login", json={**auth, "password": "invalid"}), 401)
        await checked(worker.post(BASE + "/account/login", json=auth), 204)
        person = await me(worker)
        assert {"tasks.report", "quality.decide"} <= set(person["grants"])
        assert (await workspace(worker))["stations"] == []
        assert (await checked(worker.get(SHOP + "/stations")))["total"] == 0
        await write(worker, "person.save", expected=403, **STAFF)
        await checked(worker.get(SHOP.replace("main", "other") + "/workspace"), 403)
        await write(admin, "person.save", id=pid, **{**STAFF, "stationIds": [station]})
        await checked(worker.get(SHOP + "/workspace"), 401)
        await checked(worker.post(BASE + "/account/login", json=auth), 204)
        worker.headers.pop("X-MiniMOM-Scope")
        await me(worker)
        await write(admin, "station.assign", id=station, personId=pid)
        state = await workspace(worker)
        assert len(state["stations"]) == 1 and state["stations"][0]["owner"] == "张师傅"
        assert not {"people", "changes", "roles"} & state.keys()
        await write(admin, "person.status", id=pid, active=False)
        await checked(worker.get(BASE + "/me"), 401)
        await checked(worker.post(BASE + "/account/login", json=auth), 401)

    other = create_app(app.state.settings)
    async with other.router.lifespan_context(other), http(other) as restarted:
        await checked(restarted.post(BASE + "/account/login", json=ADMIN), 204)
        await me(restarted)
        state = await workspace(restarted)
        assert state["revision"] == 6 and len(state["changes"]) == 6
        assert not next(p for p in state["people"] if p["id"] == pid)["active"]
        assert state["stations"][0]["owner"] is None
        assert SECRET not in str(state)


async def check_concurrency(admin):
    nonce = uuid4().hex
    a, b = await asyncio.gather(
        *(write(admin, "station.save", nonce=nonce, revision=0, **STATION) for _ in range(2))
    )
    assert a == b
    assert (
        await write(
            admin, "station.save", nonce=nonce, revision=0, expected=409, **{**STATION, "code": "other"}
        )
        == "idempotency_conflict"
    )
    assert await write(admin, "station.save", revision=0, expected=409, **STATION) == "revision_conflict"
    assert await write(admin, "station.save", expected=409, **{**STATION, "z": 6}) == "duplicate_record"
    assert (await workspace(admin))["revision"] == 1
    assert len((await workspace(admin))["changes"]) == 1
    await checked(
        admin.post(
            SHOP + "/commands",
            json={
                "revision": 1,
                "nonce": uuid4().hex,
                "command": {"kind": "station.save", **STATION, "actor": "admin"},
            },
        ),
        422,
    )
    admin.headers.pop("X-MiniMOM-Scope")
    await write(admin, "station.save", revision=1, expected=428, **STATION)
    await me(admin)


async def test_workshop_transactions(site):
    await check_concurrency(site[1])


async def test_independent_batches_and_shared_inventory_under_contention(site):
    _, admin = site
    first = await write(admin, "station.save", **STATION)
    second = await write(admin, "station.save", **{**STATION, "x": 6, "code": "CNC-02"})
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
    stock = await write(admin, "resource.save", type="material", name="钢坯", code="S", unit="件")
    asset = await write(
        admin, "asset.save", resourceId=stock, code="LOT-S", source="采购", location="仓库", quantity=5
    )
    order = await write(
        admin,
        "order.create",
        number="O1",
        customer="甲方",
        due="2030-12-15",
        items=[{"productId": product, "quantity": 4}, {"productId": product, "quantity": 3}],
    )
    lines = (await checked(admin.get(f"{SHOP}/orders/{order}")))["item"]["items"]
    for i, sid in enumerate([first, second]):
        vid = await write(
            admin,
            "version.save",
            productId=product,
            version=f"V{i}",
            drawing="A",
            operations=[{"name": "钻孔", "stationId": sid}],
        )
        for action in ("submit", "approve", "publish"):
            await write(admin, "version.decide", id=vid, action=action)
        await write(
            admin,
            "batch.dispatch",
            lineId=lines[i]["id"],
            versionId=vid,
            number=f"LOT{i}",
            quantity=lines[i]["quantity"],
        )
    board = await workspace(admin)
    t1, t2 = [t["id"] for t in board["tasks"]]
    initial = board["revision"]
    await asyncio.gather(
        *(write(admin, "task.act", id=t, action="claim", revision=initial) for t in (t1, t2))
    )
    assert (
        await write(admin, "task.report", id=t1, quantity=1, revision=initial, expected=409)
        == "revision_conflict"
    )
    rev = (await workspace(admin))["revision"]
    await write(admin, "task.use", id=t1, assetId=asset, quantity=4, revision=rev)
    assert (
        await write(admin, "task.use", id=t2, assetId=asset, quantity=3, revision=rev, expected=409)
        == "stock_shortage"
    )
    await write(admin, "task.use", id=t2, assetId=asset, quantity=1, revision=rev)
    rev = (await workspace(admin))["revision"]
    await asyncio.gather(
        *(write(admin, "task.report", id=t, quantity=n, revision=rev) for t, n in ((t1, 4), (t2, 3)))
    )
    state = await workspace(admin)
    assert state["resources"][0]["assets"][0]["balance"] == 0
    batches = [line["batches"][0] for line in state["orders"][0]["items"]]
    assert [b["hold"] for b in batches] == [4, 3]
    await write(admin, "batch.decide", id=batches[1]["id"], action="pass", quantity=3)
    await write(admin, "batch.decide", id=batches[1]["id"], action="release", quantity=3)
    await write(admin, "batch.decide", id=batches[1]["id"], action="ship", quantity=3)
    result = (await checked(admin.get(f"{SHOP}/orders/{order}")))["item"]
    assert result["stage"] != "delivered" and result["shipped"] == 3
    assert result["items"][0]["hold"] == 4 and result["items"][0]["shipped"] == 0


async def test_hidden_inventory_cannot_be_edited_by_scoped_staff(site):
    app, admin = site
    sid = await write(admin, "station.save", **STATION)
    fields = dict(type="machine", name="立式加工中心", code="VMC", unit="台", stationType="mill")
    rid = await write(admin, "resource.save", **fields)
    device = dict(resourceId=rid, code="VMC-1", location="车间", source="购买")
    aid = await write(admin, "asset.save", stationId=sid, **device)
    await write(admin, "person.save", **{**STAFF, "roles": ["technician"], "stationIds": []})
    async with http(app) as user:
        await checked(user.post(BASE + "/account/login", json={**ADMIN, "login": STAFF["login"]}), 204)
        await me(user)
        assert not (await workspace(user))["resources"]
        await write(user, "resource.save", id=rid, **fields, expected=403)
        await write(user, "asset.save", id=aid, stationId=None, **device, expected=403)
    assert (await workspace(admin))["resources"][0]["assets"][0]["stationId"] == sid


async def test_legacy_workshop_upgrade_needs_explicit_cli_and_retains_members(site, monkeypatch):
    app, _ = site
    db = app.state.database
    async with db.transaction() as session:
        session.add(Workshop(id="legacy", name="历史车间", timezone="Asia/Shanghai"))
        session.add(Person(id="prior", name="原成员"))
        await session.flush()
        session.add(
            Membership(
                person_id="prior",
                workshop_id="legacy",
                grants=["stations.read"],
                station_ids=None,
                file_ids=[],
            )
        )
    args = Namespace(
        command="init-workshop",
        workshop="legacy",
        workshop_name="历史车间",
        name="管理",
        login="root-admin",
        use_existing=False,
    )
    monkeypatch.setattr("minimom.__main__.getpass", lambda _: SECRET)
    with pytest.raises(Problem):
        await administer(args, db)
    args.use_existing = True
    assert "created" in await administer(args, db)
    with pytest.raises(Problem):
        await administer(args, db)
    async with http(app) as actor:
        await checked(
            actor.post(BASE + "/account/login", json={**ADMIN, "workshop": "legacy", "login": "root-admin"}),
            204,
        )
        await me(actor)
        assert len((await checked(actor.get(BASE + "/workshops/legacy/workspace")))["people"]) == 1
        ticket = await administer(Namespace(command="ticket", workshop="legacy", user="prior"), db)
        await checked(actor.post(BASE + "/session", json={"ticket": ticket}), 204)
        assert (await me(actor))["grants"] == ["stations.read"]
        await checked(actor.get(SHOP + "/workspace"), 403)


async def test_restricted_technician_cannot_drop_other_originals(site):
    app, admin = site
    sid = await write(admin, "station.save", **STATION)
    product = await write(
        admin,
        "product.save",
        name="螺母",
        code="P-1",
        material="钢",
        category="机加",
        drawingNo="D01",
        customer="机械厂",
    )
    fid = await write(
        admin,
        "file.upload",
        productId=product,
        type="drawing",
        version="B",
        name="drawing.pdf",
        content="QUJD",
    )
    await me(admin)
    fields = dict(
        productId=product, version="B", drawing="B", operations=[{"name": "铣削", "stationId": sid}]
    )
    vid = await write(admin, "version.save", **fields, fileIds=[fid])
    await write(admin, "person.save", **{**STAFF, "roles": ["technician"], "stationIds": [sid]})
    async with http(app) as tech:
        await checked(tech.post(BASE + "/account/login", json={**ADMIN, "login": STAFF["login"]}), 204)
        await me(tech)
        state = await workspace(tech)
        assert state["versions"][0]["restrictedFiles"] and "drawing.pdf" not in str(state)
        await checked(tech.get(SHOP + "/files/" + fid), 404)
        await write(tech, "version.save", id=vid, **fields, fileIds=[], expected=403)
    assert (await workspace(admin))["versions"][0]["files"][0]["id"] == fid


async def test_inventory_only_role_without_task_or_order_access(site):
    app, admin = site
    await write(admin, "person.save", **{**STAFF, "roles": ["keeper", "metrology"], "stationIds": None})
    spec = await write(admin, "resource.save", type="gauge", name="卡尺", code="GA", unit="把")
    async with http(app) as user:
        await checked(user.post(BASE + "/account/login", json={**ADMIN, "login": STAFF["login"]}), 204)
        await me(user)
        state = await workspace(user)
        assert not {"tasks", "orders", "versions", "people", "products", "changes"} & state.keys()
        assert state["resources"][0]["code"] == "GA"
        gauge = await write(user, "asset.save", resourceId=spec, code="G-1", source="采购", location="车间")
        assert (await workspace(user))["resources"][0]["assets"][0]["available"] == 0
        await write(
            user, "gauge.calibrate", id=gauge, certificate="OLD", validUntil="2001-01-01", expected=409
        )
        await write(user, "gauge.calibrate", id=gauge, certificate="NEW", validUntil="2099-01-01")
        assert (await workspace(user))["resources"][0]["assets"][0]["available"] == 1
        await checked(user.get(SHOP + "/orders"), 403)


async def test_login_counters_and_password_reset_are_serialized(site):
    app, admin = site
    person = await write(admin, "person.save", **STAFF)
    auth = {**ADMIN, "login": STAFF["login"]}
    async with http(app) as staff:
        await asyncio.gather(
            *(
                checked(staff.post(BASE + "/account/login", json={**auth, "password": "invalid"}), 401)
                for _ in range(5)
            )
        )
        await checked(staff.post(BASE + "/account/login", json=auth), 429)
        new_password = "replacement-" + uuid4().hex
        await write(admin, "person.save", id=person, **{**STAFF, "password": new_password})
        await checked(staff.post(BASE + "/account/login", json=auth), 401)
        await checked(staff.post(BASE + "/account/login", json={**auth, "password": new_password}), 204)


async def test_password_change_revokes_all_sessions(site):
    app, admin = site
    password = uuid4().hex
    url = BASE + "/account/password"
    async with http(app) as second:
        await checked(second.post(BASE + "/account/login", json=ADMIN), 204)
        await checked(admin.post(url, json={"previous": "invalid", "password": password}), 403)
        await checked(admin.post(url, json={"previous": SECRET, "password": SECRET}), 422)
        await checked(admin.post(url, json={"previous": SECRET, "password": password}), 204)
        await checked(admin.get(BASE + "/me"), 401)
        await checked(second.get(BASE + "/me"), 401)
        await checked(second.post(BASE + "/account/login", json=ADMIN), 401)
        await checked(second.post(BASE + "/account/login", json={**ADMIN, "password": password}), 204)
        await me(second)
        assert password not in str(await workspace(second))


async def test_snapshot_verifies_originals_and_excludes_sessions(site, tmp_path):
    app, admin = site
    product = await write(
        admin,
        "product.save",
        name="垫片",
        code="P-1",
        material="铝",
        category="机加",
        drawingNo="S-01",
        customer="机械厂",
    )
    file_id = await write(
        admin, "file.upload", productId=product, type="drawing", name="图纸.pdf", version="A", content="QUJD"
    )
    await me(admin)
    original = app.state.database
    target = tmp_path / "copy.db"
    assert "1 file(s)" in snapshot(original, target)
    assert target.stat().st_mode & 0o077 == 0
    with pytest.raises(SnapshotError, match="already exists"):
        snapshot(original, target)
    await write(admin, "station.save", **STATION)
    assert (await workspace(admin))["revision"] == 3

    def restore_app(name):
        return create_app(
            app.state.settings.model_copy(
                update={"database_url": SecretStr(f"sqlite+aiosqlite:///{tmp_path / name}")}
            )
        )

    restored = restore_app("restored.db")
    async with restored.router.lifespan_context(restored), http(restored) as reader:
        snapshot(restored.state.database, target, restore=True)
        assert await restored.state.database.ready()
        reader.cookies.update(admin.cookies)
        await checked(reader.get(BASE + "/me"), 401)
        await checked(reader.post(BASE + "/account/login", json=ADMIN), 204)
        await me(reader)
        assert (await workspace(reader))["revision"] == 2
        assert (await reader.get(SHOP + "/files/" + file_id)).content == b"ABC"
        with pytest.raises(SnapshotError, match="already exists"):
            snapshot(restored.state.database, target, restore=True)
    with closing(sqlite3.connect(target)) as db:
        with db:
            db.execute("UPDATE file_revisions SET content=?", (b"BAD",))
    invalid = restore_app("invalid.db")
    async with invalid.router.lifespan_context(invalid):
        with pytest.raises(SnapshotError, match="verification"):
            snapshot(invalid.state.database, target, restore=True)
    assert not (tmp_path / "invalid.db").exists()


@pytest.mark.skipif(
    not os.getenv("MINIMOM_TEST_FACTORY_URL"), reason="requires a separate empty PostgreSQL database"
)
async def test_factory_postgres():
    url = make_url(os.environ["MINIMOM_TEST_FACTORY_URL"])
    assert url.drivername == "postgresql+asyncpg" and (url.database or "").startswith("minimom_test_")
    assert not url.host or url.host in {"127.0.0.1", "localhost"}
    assert "host" not in url.query or str(url.query["host"]).startswith("/")
    app = create_app(
        Settings(
            environment="local",
            serve_ui=False,
            public_origin="http://localhost:8100",
            database_url=SecretStr(url.render_as_string(hide_password=False)),
        )
    )
    async with app.router.lifespan_context(app), http(app) as admin:
        await app.state.database.migrate()
        await setup(admin)
        await check_concurrency(admin)
        await factory_flow(app, admin)
        await independent_workstations(app, admin)


async def independent_workstations(app, admin):
    """Twenty operators take independent jobs from the same workbench revision."""
    revision = (await workspace(admin))["revision"]

    async def add(kind, **payload):
        nonlocal revision
        result = await write(admin, kind, revision=revision, **payload)
        revision += 1
        return result

    product = await add(
        "product.save",
        name="联调工件",
        code="TEAM",
        material="钢",
        category="机加",
        drawingNo="D",
        customer="测试",
    )
    async with AsyncExitStack() as stack:
        members = []
        for index in range(20):
            station = await add(
                "station.save",
                **{**STATION, "code": f"TEAM-{index:02d}", "x": index % 5 * 4 - 8, "z": index // 5 * 4 - 6},
            )
            login = f"worker{index}"
            await add(
                "person.save",
                **{
                    **STAFF,
                    "login": login,
                    "roles": ["operator"],
                    "name": f"操作工{index}",
                    "code": f"TG{index}",
                    "stationIds": [station],
                },
            )
            version = await add(
                "version.save",
                productId=product,
                version=f"A.{index}",
                drawing="D",
                operations=[{"name": "铣削", "stationId": station}],
            )
            for action in ("submit", "approve", "publish"):
                await add("version.decide", id=version, action=action)
            order = await add(
                "order.create",
                number=f"T-{index}",
                customer="测试",
                due="2030-12-16",
                items=[{"productId": product, "quantity": 3}],
            )
            line = (await checked(admin.get(f"{SHOP}/orders/{order}")))["item"]["items"][0]
            await add(
                "batch.dispatch", number=f"TL-{index}", lineId=line["id"], versionId=version, quantity=3
            )
            user = await stack.enter_async_context(http(app))
            await checked(user.post(BASE + "/account/login", json={**ADMIN, "login": login}), 204)
            await me(user)
            members.append((user, station))

        async def see_one(user, station):
            data = await workspace(user)
            assert len(data["tasks"]) == len(data["stations"]) == 1
            assert data["revision"] == revision and data["tasks"][0]["stationId"] == station
            assert not {"orders", "people", "changes", "products"} & data.keys()
            return user, data["tasks"][0]["id"]

        crew = await asyncio.gather(*(see_one(*member) for member in members))
        await asyncio.gather(
            *(write(user, "task.act", id=tid, action="claim", revision=revision) for user, tid in crew)
        )
        result = await workspace(admin)
        assert result["revision"] == revision + len(crew)
        assert {t["id"] for t in result["tasks"] if t["state"] == "running"} == {tid for _, tid in crew}


async def test_complete_flow(site):
    app, admin = site
    await write(admin, "station.save", **STATION)
    await factory_flow(app, admin)


async def contest_task(app, admin, station, task, file_id):
    """Two different operators see the same unclaimed job. Only one can take it."""
    async with http(app) as a, http(app) as b:
        users = [a, b]
        ids = []
        for index, user in enumerate(users):
            login = f"staff{index}"
            info = {
                **STAFF,
                "code": f"OP-{index}",
                "login": login,
                "roles": ["operator"],
                "stationIds": [station],
            }
            ids.append(await write(admin, "person.save", **info))
            await checked(user.post(BASE + "/account/login", json={**ADMIN, "login": login}), 204)
            await me(user)
            visible = await workspace(user)
            assert [row["id"] for row in visible["tasks"]] == [task]
            assert not visible["tasks"][0]["files"] and "orders" not in visible
            await checked(user.get(SHOP + "/files/" + file_id), 403)
        revision = (await workspace(admin))["revision"]
        responses = await asyncio.gather(
            *[
                user.post(
                    SHOP + "/commands",
                    json={
                        "revision": revision,
                        "nonce": uuid4().hex,
                        "command": {"kind": "task.act", "id": task, "action": "claim"},
                    },
                )
                for user in users
            ]
        )
        assert sorted(r.status_code for r in responses) == [200, 409]
        won = next(i for i, r in enumerate(responses) if r.status_code == 200)
        holder, other = users[won], users[1 - won]
        await me(holder)
        state = await workspace(holder)
        assert state["tasks"][0]["operatorId"] == ids[won]
        assert state["tasks"][0]["files"][0]["id"] == file_id
        assert state["revision"] == revision + 1
        assert await write(other, "task.act", id=task, action="claim", expected=409) == "already_claimed"
        assert await write(other, "task.report", id=task, quantity=1, expected=403) == "not_operator"
        assert (
            await write(admin, "person.status", id=ids[won], active=False, expected=409)
            == "handover_required"
        )
        await write(holder, "task.act", action="block", id=task, note="换班暂停")
        manager = await me(admin)
        await write(admin, "task.assign", id=task, personId=manager["id"], note="管理员接班")
        await me(holder)
        assert not (await workspace(holder))["tasks"][0]["files"]
        await write(admin, "person.status", id=ids[won], active=False)
        await checked(holder.get(BASE + "/me"), 401)
        await write(admin, "task.act", id=task, action="resume", note="完成交接")


async def factory_flow(app, admin):
    """Verify a real two-operation batch with files, evidence, stock, rework, hold and delivery."""

    async def get(path):
        return await checked(admin.get(SHOP + path))

    async def add(kind, **fields):
        item = await write(admin, kind, **fields)
        if kind.endswith(".upload"):
            await me(admin)
        return item

    station = (await get("/stations"))["items"][0]["id"]
    qc = await add("station.save", name="终检", code="QC-01", type="qc", x=6, z=-5, angle=0)
    product = await add(
        "product.save",
        name="液压阀块",
        code="P-01",
        material="铝",
        category="机加",
        drawingNo="DWG-001",
        customer="精密机械",
    )
    f = await add(
        "file.upload", productId=product, type="part", name="阀块.step", version="A", content="QUJD"
    )
    raw = await admin.get(SHOP + "/files/" + f)
    assert raw.content == b"ABC" and "attachment" in raw.headers["content-disposition"]
    files = await get(f"/products/{product}/engineering")
    assert files["item"]["revisions"][0]["name"] == "阀块.step"
    machine = await add(
        "resource.save", code="VMC", name="立加", type="machine", unit="台", stationType="mill"
    )
    stock = await add("resource.save", code="AL", name="铝坯", type="material", unit="件")
    await add(
        "asset.save", resourceId=machine, code="EQ01", stationId=station, source="采购", location="车间"
    )
    asset = await add("asset.save", resourceId=stock, code="AL01", quantity=8, source="采购", location="仓库")
    gauge = await add("resource.save", code="CL", name="卡尺", type="gauge", unit="把")
    g = await add("asset.save", resourceId=gauge, code="CL-12", source="外购", location="检验")
    await add("gauge.calibrate", id=g, certificate="CERT-A", validUntil="2099-01-01")
    models = []
    for rid in (machine, stock):
        mid = await add(
            "model.upload",
            name="说明.step",
            version="1",
            resourceId=rid,
            content="QUJD",
            purpose="cam",
            unit="mm",
            source="自建",
            license="自用",
            target="CAM",
        )
        models.append(mid)
        assert (await get(f"/resources/{rid}/model-versions/{mid}"))["item"]["validation"] == "unverified"
    assert (await get("/resources?type=material"))["total"] == 1
    pad = await add("resource.save", code="PAD", name="抛光片", type="material", unit="片")
    pad_lot = await add(
        "asset.save", resourceId=pad, code="PAD-01", quantity=1, source="采购", location="检验"
    )
    process = dict(
        productId=product,
        fileIds=[f],
        operations=[
            {"name": "铣削", "stationId": station, "requirements": [{"resourceId": stock, "quantity": 5}]},
            {
                "name": "抛光与终检",
                "stationId": qc,
                "requirements": [{"resourceId": pad, "quantity": 1}, {"resourceId": gauge, "quantity": 1}],
            },
        ],
    )

    async def publish(version):
        vid = await add("version.save", version=version, drawing=version, **process)
        await add("version.decide", action="publish", id=vid, expected=409)
        for action in ("submit", "approve", "publish"):
            await add("version.decide", action=action, id=vid)
        return vid

    vid = await publish("A")
    assert (await get("/products"))["total"] == 1
    op = (await get(f"/versions/{vid}"))["item"]["operations"][0]["id"]
    manifest = await add(
        "setup.archive",
        versionId=vid,
        operationId=op,
        partFileId=f,
        modelId=models[0],
        stockModelId=models[1],
    )
    setup = (await get(f"/process-versions/{vid}/operations/{op}/setups"))["item"]["setups"][0]["id"]
    live = await get(f"/setup-revisions/{setup}/manifest?purpose=cam&target=CAM")
    assert live["item"] == (await get(f"/manifests/{manifest}"))["item"]
    oid = await add(
        "order.create",
        customer="精密机械",
        number="SO-1216-01",
        due="2030-12-05",
        items=[{"productId": product, "quantity": 5}],
    )
    snap = (await get("/orders"))["snapshotId"]
    summary = await get("/orders/summary?snapshotId=" + snap)
    assert summary["total"] == 1
    snap = summary["snapshotId"]
    assert (await get("/orders?snapshotId=" + snap))["items"][0]["quantity"] == 5
    line = (await get(f"/orders/{oid}"))["item"]["items"][0]
    batch = await add("batch.dispatch", lineId=line["id"], versionId=vid, quantity=5, number="B1")
    await checked(admin.get(SHOP + "/orders?snapshotId=" + snap), 409)
    await add("batch.dispatch", lineId=line["id"], versionId=vid, quantity=1, number="B2", expected=409)
    new = await publish("B")
    await add("version.decide", id=vid, action="archive", note="新版已发布")
    first, second = (await get("/tasks"))["items"]
    await add("task.act", action="claim", id=second["id"], expected=409)
    await contest_task(app, admin, station, first["id"], f)
    await add("batch.change", id=batch, versionId=new, reason="换版", expected=409)
    await add("task.report", id=first["id"], quantity=5, expected=409)
    await add("task.use", id=first["id"], assetId=asset, quantity=9, expected=409)
    await add("task.use", id=first["id"], assetId=asset, quantity=5)
    await add("task.report", id=first["id"], quantity=6, expected=409)
    revision = (await workspace(admin))["revision"]
    nonce = uuid4().hex
    await asyncio.gather(
        *[add("task.report", id=first["id"], quantity=5, revision=revision, nonce=nonce) for _ in range(2)]
    )
    state = await workspace(admin)
    assert state["revision"] == revision + 1
    assert [e["quantity"] for e in state["tasks"][0]["records"] if e["kind"] == "report"] == [5]
    usage = (await get("/tasks/" + first["id"] + "/resource-snapshots"))["item"]
    assert usage["uses"][0]["quantity"] == 5 and usage["uses"][0]["endedAt"]
    packet = (await get("/packages/" + usage["packageId"]))["item"]
    assert packet["drawing"] == "A" and packet["batches"][0]["id"] == batch
    assert (await get("/resources?type=material"))["items"][0]["assets"][0]["available"] == 3
    await add("task.act", id=second["id"], action="claim")
    await add("task.use", id=second["id"], assetId=pad_lot, quantity=1)
    await add("task.use", id=second["id"], assetId=g, quantity=1)
    await add("task.report", id=second["id"], quantity=5)
    reading = {
        "feature": "孔径",
        "value": "14.020",
        "unit": "mm",
        "lower": "13.98",
        "upper": "14.02",
        "gaugeId": g,
    }
    oversized = {**reading, "value": "14.021"}
    assert (
        await add("batch.decide", id=batch, action="pass", quantity=4, measurements=[oversized], expected=409)
        == "out_of_tolerance"
    )
    await add(
        "batch.decide",
        id=batch,
        action="pass",
        quantity=4,
        measurements=[{**reading, "gaugeId": asset}],
        expected=422,
    )
    await add(
        "batch.decide",
        id=batch,
        action="pass",
        quantity=4,
        measurements=[{**reading, "lower": "15"}],
        expected=422,
    )
    await add("batch.decide", id=batch, action="pass", quantity=4, measurements=[reading])
    await add(
        "batch.decide", id=batch, action="rework", quantity=1, note="尺寸超差", measurements=[oversized]
    )
    records = (await workspace(admin))["orders"][0]["items"][0]["batches"][0]["records"]
    assert records[0]["measurements"][0]["outside"]
    assert records[1]["measurements"] == [
        {**reading, "outside": False, "gaugeCode": "CL-12", "validUntil": "2099-01-01"}
    ]
    await add("task.act", id=second["id"], action="claim")
    # Rework must reacquire the returned gauge, but cannot consume the same material twice.
    assert await add("task.report", id=second["id"], quantity=1, expected=409) == "missing_resources"
    await add("task.use", id=second["id"], assetId=g, quantity=1)
    await add("task.report", id=second["id"], quantity=1)
    uses = (await get("/tasks/" + second["id"] + "/resource-snapshots"))["item"]["uses"]
    assert [u["resourceId"] for u in uses].count(pad) == 1
    assert [u["resourceId"] for u in uses].count(gauge) == 2
    assert all(u["endedAt"] for u in uses)
    assert (await get("/resources?type=material"))["items"][1]["assets"][0]["available"] == 0
    await add("batch.decide", id=batch, action="pass", quantity=1)
    await add("batch.decide", id=batch, action="freeze", quantity=1, note="待复判")
    assert (await get(f"/orders/{oid}"))["item"]["state"] == "blocked"
    await add("batch.decide", id=batch, action="release", quantity=4)
    assert await add("batch.decide", id=batch, action="ship", quantity=5, expected=409) == "excess_delivery"
    item = (await get(f"/orders/{oid}"))["item"]["items"][0]
    assert item["available"] == 4 and item["shipped"] == 0
    await add("batch.decide", id=batch, action="unfreeze", quantity=1, note="复判通过")
    await add("batch.decide", id=batch, action="release", quantity=1)
    await add("batch.decide", id=batch, action="ship", quantity=5)
    assert (await get(f"/orders/{oid}"))["item"]["stage"] == "delivered"
    fresh = (await get("/orders"))["snapshotId"]
    assert (await get("/orders/summary?snapshotId=" + fresh))["counts"]["open"] == 0
