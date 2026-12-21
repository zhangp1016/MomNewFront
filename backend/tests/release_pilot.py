"""Optional real HTTPS acceptance on an EMPTY disposable PostgreSQL database.

Runs through the normal application routes with the original non-machining training kit.
No external model, production server, physical device or shared browser credential is used.
"""

import asyncio
import socket
import ssl
import subprocess
from contextlib import AsyncExitStack, asynccontextmanager
from datetime import date, timedelta
from uuid import uuid4

import httpx
import uvicorn
from pydantic import SecretStr
from sqlalchemy import text
from test_areas import postgres_url
from test_factory import BASE, SHOP, checked, me, workspace, write
from test_workbench import encode

from examples.experience.kit import open_kit
from examples.experience.parts import PACKS
from minimom.app import create_app
from minimom.config import Settings
from minimom.factory.accounts import Setup, initialize
from minimom.release import inspect_database

BOARD = SHOP + "/wallboard"
PART = next(p for p in PACKS if p.code == "F-301" and p.drawing == "B")


@asynccontextmanager
async def secure_site(folder):
    cert, key = folder / "localhost.pem", folder / "localhost.key"
    url = postgres_url("MINIMOM_TEST_PILOT_URL")
    await asyncio.to_thread(
        subprocess.run,
        [
            "openssl",
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-days",
            "1",
            "-subj",
            "/CN=localhost",
            "-addext",
            "subjectAltName=IP:127.0.0.1",
            "-keyout",
            str(key),
            "-out",
            str(cert),
        ],
        check=True,
        capture_output=True,
    )
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        origin = f"https://127.0.0.1:{sock.getsockname()[1]}"
        app = create_app(
            Settings(
                environment="production",
                public_origin=origin,
                serve_ui=True,
                database_url=SecretStr(url),
                ai_mode="off",
                ai_allow_external=False,
                ai_key=SecretStr(""),
                ai_master_key=SecretStr(""),
                ai_factory_id="",
                ai_url="",
                ai_model="",
                mdc_directory=None,
                backup_directory=None,
                experience_directory=None,
            )
        )
        db = app.state.database
        try:
            async with db.sessions() as s:
                assert not await s.scalar(
                    text("SELECT count(*) FROM information_schema.tables WHERE table_schema='public'")
                ), "Pilot requires a NEW empty test database"
            await db.migrate()
        except BaseException:
            await db.close()
            raise
        server = uvicorn.Server(
            uvicorn.Config(
                app,
                log_level="error",
                access_log=False,
                proxy_headers=False,
                ssl_certfile=str(cert),
                ssl_keyfile=str(key),
            )
        )
        runner = asyncio.create_task(server.serve(sockets=[sock]))
        try:
            async with asyncio.timeout(15):
                while not server.started:
                    assert not runner.done()
                    await asyncio.sleep(0.05)
            context = ssl.create_default_context(cafile=str(cert))
            async with AsyncExitStack() as stack:

                async def client():
                    return await stack.enter_async_context(
                        httpx.AsyncClient(
                            base_url=origin,
                            headers={"Origin": origin},
                            trust_env=False,
                            verify=context,
                            timeout=10,
                        )
                    )

                yield app.state.database, client
        finally:
            server.should_exit = True
            await runner


async def prepare(db, client):
    setup = dict(
        workshop="main",
        login="admin",
        name="车削车间",
        manager="管理员",
        factoryName="协作验收厂",
        password=uuid4().hex,
    )
    admin = await client()
    assert (await checked(admin.get("/health/ready")))["status"] == "ready"
    assert not (await checked(admin.get(BASE + "/access")))["setup"]
    await checked(admin.post(BASE + "/account/setup", json=setup), 403)
    for path in ["/openapi.json", BASE + "/experience", "/experience/api/v1/experience"]:
        assert (await admin.get(path)).status_code == 404
    for path in [BASE, "/experience" + BASE]:
        shortcut = await admin.post(path + "/account/experience", json={"profile": "admin"})
        assert shortcut.status_code == 404 and not shortcut.cookies
    root = await admin.get("/?screen=production")
    assert root.status_code == 200 and '<meta name="minimom-experience" content="off">' in root.text
    async with db.transaction() as session:
        await initialize(session, Setup(**setup), "pilot-init")

    async def enter(browser, login, password):
        response = await browser.post(BASE + "/account/login", json=dict(login=login, password=password))
        assert response.status_code == 204
        assert all(
            f in response.headers["set-cookie"].lower()
            for f in ["__host-minimom", "secure", "httponly", "samesite=strict", "path=/"]
        )
        return await me(browser)

    await enter(admin, "admin", setup["password"])
    st = ["lathe", "mill", "qc"]
    a = (await workspace(admin))["areas"][0]["id"]
    b = await write(admin, "area.save", code="B02", name="数控铣削车间")
    stations = [
        await write(
            admin,
            "station.save",
            code=code,
            name=name,
            type=kind,
            areaId=a if i == 0 else b,
            x=-5 if i == 1 else 5,
            z=0,
            angle=0,
        )
        for i, (code, kind, name) in enumerate(
            zip(PART.stations, st, ("车削", "加工中心", "终检"), strict=True)
        )
    ]
    users = {"admin": admin}
    for login, role in [
        ("tech", "technician"),
        ("review", "reviewer"),
        ("plan", "planner"),
        ("qa", "quality"),
        ("turn", "operator"),
        ("mill", "operator"),
        ("tv", "display"),
    ]:
        grant = dict(roles=[role], stationIds=None)
        if role == "operator":
            i = int(login == "mill")
            grant = dict(assignments=[dict(areaId=[a, b][i], roles=[role], stationIds=[stations[i]])])
        password = uuid4().hex
        await write(
            admin,
            "person.save",
            code="T-" + login,
            name="验收" + login,
            login=login,
            password=password,
            **grant,
        )
        users[login] = await client()
        await enter(users[login], login, password)
    await checked(users["tv"].get(SHOP + "/workspace"), 403)
    print("Production HTTPS, CLI bootstrap, secure session and 8 logins OK")
    return users, stations


async def publish(users, stations):
    tech, qa, review = users["tech"], users["qa"], users["review"]
    p = PART
    product = await write(
        tech,
        "product.save",
        name=p.title,
        code=p.code,
        material=p.material,
        drawingNo=p.ref,
        category=p.category,
        customer=p.customer,
    )
    stock = await write(tech, "resource.save", code="RM", name="法兰毛坯", type="material", unit="件")
    lot = await write(
        tech, "asset.save", resourceId=stock, code="RM01", quantity=30, source="试用", location="共享库"
    )
    steps = [
        dict(
            name=name,
            code=f"OP{i}0",
            stationId=station,
            requiredTypes=["drawing", "route"] + (["process", "program"] if i < 3 else ["inspection"]),
        )
        for i, (name, station) in enumerate(zip(p.names, stations, strict=True), 1)
    ]
    steps[0]["requirements"] = [dict(resourceId=stock, quantity=1, perPiece=True)]
    files = open_kit()[p.key]
    uploads = []
    for k, i in [
        ("drawing", None),
        ("route", None),
        ("step1", 0),
        ("nc1", 0),
        ("step2", 1),
        ("nc2", 1),
        ("quality", 2),
    ]:
        kind, name, data = files[k]
        uploads.append(
            dict(
                type=kind,
                name=name,
                version=p.drawing if k == "drawing" else p.version,
                content=encode(data),
                operation=i,
            )
        )
    vid = await write(
        tech,
        "version.upload",
        productId=product,
        version=p.version,
        drawing=p.drawing,
        operations=steps,
        uploads=uploads,
        requiresSign=True,
    )
    for browser in users.values():
        await me(browser)
    await write(tech, "version.decide", action="submit", id=vid)
    assert (
        await write(review, "version.decide", action="approve", id=vid, expected=409) == "signature_required"
    )
    await write(qa, "version.decide", action="sign", id=vid, note="检验依据已核对")
    for action in ("approve", "publish"):
        await write(review, "version.decide", action=action, id=vid)
    records = (await workspace(review))["products"][0]["files"]
    originals = {name: content for _, name, content in files.values()}
    assert len(records) == 7
    for f in records:
        assert (await review.get(SHOP + "/files/" + f["id"])).content == originals[f["name"]]
    print("7 originals including drawing, operation cards, inspection and NC references verified")
    return product, vid, lot


async def production(users, product, version, lot):
    plan, qa, turn, mill, tv = (users[k] for k in ("plan", "qa", "turn", "mill", "tv"))
    today = date.fromisoformat((await me(plan))["workshop"]["businessDate"])
    await write(
        plan,
        "order.create",
        customer=PART.customer,
        number="FL-024",
        due=(today + timedelta(days=2)).isoformat(),
        items=[dict(productId=product, quantity=24)],
    )
    line = (await workspace(plan))["orders"][0]["items"][0]["id"]
    batch = await write(
        plan,
        "batch.dispatch",
        lineId=line,
        versionId=version,
        number="PC-024",
        quantity=24,
        firstArticle=True,
    )
    first, second, last = (t["id"] for t in (await workspace(plan))["tasks"])

    async def board():
        return await checked(tv.get(BOARD))

    await me(turn)
    await write(turn, "task.act", id=first, action="claim")
    await me(turn)
    assert await write(turn, "task.report", id=first, quantity=1, expected=409) == "missing_resources"
    await write(turn, "task.use", id=first, assetId=lot, quantity=24)
    await write(turn, "task.report", id=first, quantity=1)
    assert await write(turn, "task.report", id=first, quantity=23, expected=409) == "first_required"
    await write(turn, "task.first", id=first, decision="accept", reason="兼岗边界核对", expected=403)
    screen = await board()
    assert any(s["counts"].get("first") == 1 for s in screen["stations"])
    await write(qa, "task.first", id=first, decision="accept", reason="首件复核合格")
    await write(turn, "task.report", id=first, quantity=23)
    await me(turn)
    await me(mill)
    move = (await workspace(mill))["transfers"][0]["id"]
    await write(mill, "handoff.act", action="receive", id=move, quantity=23, note="清点少一件")
    assert (await board())["transfers"] == [
        dict(state="discrepancy", source="TC-01", target="VMC-03", count=1)
    ]
    await write(mill, "task.act", id=second, action="claim", expected=409)
    await write(turn, "handoff.act", id=move, action="resolve", quantity=24, note="补齐并复核")
    await write(mill, "task.act", id=second, action="claim", received=24)
    await me(mill)
    await write(mill, "task.act", id=second, action="block", note="暂停复核钻头")
    assert any(r["counts"].get("blocked") == 1 for r in (await board())["stations"])
    await write(mill, "task.act", id=second, action="resume", note="已确认")
    revision = (await workspace(mill))["revision"]
    # Finishing the task also revokes the operator's access to its files.
    # The second request must respect the new scope even when it is a retry.
    old_scope = mill.headers["X-MiniMOM-Scope"]
    report = {
        "nonce": uuid4().hex,
        "revision": revision,
        "command": {"kind": "task.report", "id": second, "quantity": 24},
    }
    responses = await asyncio.gather(*(mill.post(SHOP + "/commands", json=report) for _ in range(2)))
    first_ack, duplicate = sorted(responses, key=lambda r: r.status_code)
    assert first_ack.status_code == 200 and not first_ack.json()["replay"]
    assert duplicate.status_code == 403 and duplicate.json()["error"]["code"] == "scope_changed"
    assert (await me(mill))["scopeRevision"] != old_scope
    again = await checked(mill.post(SHOP + "/commands", json=report))
    assert again == dict(first_ack.json(), replay=True)
    assert (await workspace(users["admin"]))["revision"] == revision + 1
    print("Duplicate completion: stale scope rejected, same nonce replayed once after refresh")
    await write(qa, "task.act", id=last, action="claim")
    await write(qa, "task.report", id=last, quantity=24)
    print("Stock prerequisite, first article, 24/23/24 receipt, block/resume and duplicate submit OK")
    before = await board()
    assert sum(d["reported"] for d in before["output"]) == 72
    assert sum(row["inspection"] for row in before["stations"]) == 24 and not before["transfers"]
    limits = dict(feature="总长", unit="mm", lower="11.9", upper="12.1")
    for value, status in [("12.15", 409), ("12.01", 200)]:
        reason = await write(
            qa,
            "batch.decide",
            action="pass",
            id=batch,
            quantity=24,
            expected=status,
            measurements=[dict(**limits, value=value)],
        )
        if status == 409:
            assert reason == "out_of_tolerance"
    await write(plan, "delivery.create", drawing="B", lineId=line, quantity=1, expected=409)
    await write(qa, "batch.decide", id=batch, action="release", quantity=24)
    await write(plan, "delivery.create", drawing="A", lineId=line, quantity=24, expected=409)
    await write(plan, "delivery.create", drawing="B", lineId=line, quantity=20)
    assert (await board())["delivery"]["open"] == 1
    await write(plan, "delivery.create", drawing="B", lineId=line, quantity=4)
    order = (await workspace(plan))["orders"][0]
    assert order["shipped"] == 24 and order["outstanding"] == 0
    assert (await board())["delivery"]["open"] == 0
    print("Measurement, release, wrong drawing gate, two shipments (20+4), 72 operation units OK")


async def test_release_over_tls(tmp_path):
    async with secure_site(tmp_path) as (db, client):
        users, stations = await prepare(db, client)
        product, vid, lot = await publish(users, stations)
        await production(users, product, vid, lot)
        check = await inspect_database(db)
        assert check["ok"] and check["counts"]["file_revisions"] == 7
        print(check)
