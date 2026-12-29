"""Release gate tests through the real command/permission boundary, no seeded DB mutations."""

import asyncio
import os
from datetime import date, timedelta
from uuid import uuid4

import pytest
from pydantic import SecretStr
from sqlalchemy.engine import make_url
from test_factory import SHOP, STATION, checked, http, setup, workspace, write
from test_factory import site as _site
from test_workbench import PRODUCT, by_id, order_line, person, publish

from minimom.app import create_app
from minimom.config import Settings
from minimom.release import inspect_database
from minimom.rotation import rotate
from minimom.snapshot import SnapshotError

site = _site


async def operations(a, *, first=False, quantity=20):
    stations = [
        await write(a, "station.save", **{**STATION, "code": code, "x": x, "type": kind})
        for code, x, kind in [("R01", -6, "mill"), ("F02", 0, "mill"), ("I03", 6, "qc")]
    ]
    pid = await write(a, "product.save", **PRODUCT)
    vid = await publish(
        a,
        pid,
        "A",
        [
            dict(name=name, stationId=sid)
            for name, sid in zip(("粗铣", "精铣", "终检"), stations, strict=True)
        ],
    )
    line = await order_line(a, pid, quantity)
    bid = await write(
        a, "batch.dispatch", lineId=line, versionId=vid, quantity=quantity, number="B01", firstArticle=first
    )
    d = await workspace(a)
    return d["orders"][0]["id"], line, vid, bid, [t["id"] for t in d["tasks"]]


async def finish(a, t, n):
    await write(a, "task.act", id=t, action="claim")
    await write(a, "task.report", id=t, quantity=n)


async def decide(a, b, action, n, **kwargs):
    return await write(a, "batch.decide", id=b, action=action, quantity=n, note="现场确认", **kwargs)


async def test_return_to_previous_step_and_replace_one_scrap(site):
    app, a = site
    oid, line, vid, b, tasks = await operations(a)
    r, f, q = tasks
    await write(a, "task.act", id=r, action="claim")
    await write(a, "task.report", id=r, quantity=15)
    task = by_id((await workspace(a))["tasks"], r)
    report = task["records"][0]["id"]
    fix = dict(id=r, reportId=report, quantity=12, reason="多报三件", nonce=uuid4().hex)
    await asyncio.gather(*(write(a, "task.correct", **fix) for _ in range(2)))
    fix.pop("nonce")
    assert await write(a, "task.correct", **fix, expected=409) == "correction_locked"
    assert by_id((await workspace(a))["tasks"], r)["done"] == 12
    await write(a, "task.report", id=r, quantity=8)
    await finish(a, f, 20)
    await finish(a, q, 20)
    await decide(a, b, "pass", 17)
    await decide(a, b, "rework", 2, reworkTaskId=f)
    await decide(a, b, "scrap", 1)
    await decide(a, b, "release", 17)
    await decide(a, b, "ship", 17)
    d = await workspace(a)
    o = by_id(d["orders"], oid)
    assert (o["outstanding"], o["available"], o["scrapped"], o["items"][0]["unplanned"]) == (3, 0, 1, 0)
    assert (
        await write(a, "batch.dispatch", lineId=line, versionId=vid, quantity=1, number="B02", expected=409)
        == "over_allocated"
    )
    new = [t for t in d["tasks"] if t["purpose"] == "rework"]
    assert [(t["name"], t["quantity"], t["state"]) for t in new] == [
        ("精铣", 2, "ready"),
        ("终检", 2, "waiting"),
    ]
    rw = new[0]["batchId"]
    for t in new:
        await finish(a, t["id"], 2)
    assert await decide(a, rw, "release", 2, expected=409) == "excess_release"
    await decide(a, rw, "pass", 2)
    await decide(a, rw, "release", 2)
    rep = dict(id=b, quantity=1, number="B03", reason="按报废单补投")
    replacement = await write(a, "batch.replace", **rep)
    assert await write(a, "batch.replace", **rep, expected=409) == "replacement_limit"
    for t in (await workspace(a))["tasks"]:
        if t["batchId"] == replacement:
            await finish(a, t["id"], 1)
    await decide(a, replacement, "pass", 1)
    await decide(a, replacement, "release", 1)
    await write(a, "delivery.create", lineId=line, drawing="A", quantity=3)
    o = by_id((await workspace(a))["orders"], oid)
    assert o["deliveredOn"] and (o["shipped"], o["good"], o["outstanding"]) == (20, 20, 0)
    doc = next(x for x in o["deliveries"] if x["quantity"] == 3)
    rev = dict(id=doc["id"], batchId=rw, quantity=1, reason="装箱核对")
    await write(a, "delivery.adjust", action="correct", **rev)
    o = by_id((await workspace(a))["orders"], oid)
    assert (o["available"], o["outstanding"], o["good"]) == (1, 1, 20)
    await write(a, "delivery.adjust", action="return", **rev)
    assert await write(a, "delivery.adjust", action="return", **rev, expected=409) == "delivery_limit"
    o = by_id((await workspace(a))["orders"], oid)
    assert (o["available"], o["outstanding"], o["good"]) == (1, 2, 19)
    assert by_id(o["items"][0]["batches"], rw)["hold"] == 1
    await decide(a, rw, "pass", 1)
    await decide(a, rw, "release", 1)
    await decide(a, rw, "ship", 2)
    assert (await workspace(a))["orders"][0]["state"] == "delivered"
    checks = await inspect_database(app.state.database)
    assert checks["ok"], checks


async def test_order_board_tracks_submission_separately_from_private_drafts(site):
    _, a = site
    sid = await write(a, "station.save", **STATION)
    pid = await write(a, "product.save", **PRODUCT)
    await write(a, "order.draft", customer="测试客户", items=[dict(productId=pid)])
    assert not (await workspace(a))["orders"]
    await order_line(a, pid, 12)
    vid = await write(
        a,
        "version.save",
        productId=pid,
        drawing="A",
        version="A.1",
        operations=[dict(name="车削", stationId=sid)],
        fileIds=[],
    )
    for action, phase in [
        (None, "register"),
        ("submit", "prepare"),
        ("approve", "prepare"),
        ("publish", "arrange"),
    ]:
        if action:
            await write(a, "version.decide", id=vid, action=action)
        data = await workspace(a)
        assert len(data["drafts"]) == len(data["orders"]) == 1
        assert data["orders"][0]["stage"] == phase


async def test_withdraw_quantity_and_archive(site):
    _, a = site
    oid, line, v, b, _ = await operations(a)
    cmd = dict(id=oid, reason="客户变更")
    qty = dict(**cmd, action="quantity", lineId=line, quantity=12)
    assert await write(a, "order.adjust", **qty, expected=409) == "order_allocated"
    await write(a, "order.adjust", action="withdraw", batchId=b, **cmd)
    await write(a, "order.adjust", **qty)
    assert not (await workspace(a))["tasks"]
    new = dict(lineId=line, versionId=v, number="B02", quantity=12)
    await write(a, "batch.dispatch", **new)
    await write(a, "order.adjust", action="cancel", **cmd)
    d = await workspace(a)
    assert not d["orders"] and not d["tasks"] and len(d["cancelledOrders"][0]["adjustments"]) == 3
    assert await write(a, "batch.dispatch", **new, expected=409) == "order_closed"
    assert await decide(a, b, "pass", 1, expected=409) == "batch_locked"


async def test_first_article_and_refusal_of_downstream_corrections(site):
    app, a = site
    oid, _, _, _, (r, f, q) = await operations(a, first=True, quantity=2)

    async def cross_check(done, *, inspection=False, retry=False):
        for query in ("", "?catalog=compact&operations=index"):
            d = await checked(a.get(SHOP + "/workspace" + query))
            t = by_id(d["tasks"], r)
            assert t["state"] == "running" and t["done"] == done
            assert t["firstRetest"] is retry
            action = d["orders"][0].get("attention") or {}
            if inspection:
                assert action["code"] == "first" and action["retest"] is retry
                quantities = (action["inspectionQuantity"], action["batchQuantity"], action["quantity"])
                assert quantities == (1, 2, 2)
            else:
                assert action.get("code") != "first"
        panel = await checked(a.get(SHOP + "/wallboard"))
        station = next(st for st in panel["stations"] if st["code"] == "R01")
        phase = "first" if inspection else "running"
        assert station["counts"] == {phase: 1}
        progress = station["progress"]
        assert (progress["kind"], progress["done"], progress["quantity"]) == (phase, done, 2)
        assert progress.get("awaitingReport", False) == (done == 0)
        assert progress.get("retest", False) == retry

    await write(a, "task.act", action="claim", id=r)
    await cross_check(0)
    assert await write(a, "task.report", id=r, quantity=2, expected=409) == "first_required"
    await write(a, "task.report", id=r, quantity=1)
    await cross_check(1, inspection=True)
    assert await write(a, "task.report", id=r, quantity=1, expected=409) == "first_required"
    async with http(app) as worker:
        await person(app, a, worker, ["operator"])
        await write(worker, "task.first", id=r, decision="accept", reason="试图自审", expected=403)
    await write(a, "task.first", id=r, decision="reject", reason="返修定位面")
    await cross_check(0, retry=True)
    await write(a, "task.report", id=r, quantity=1)
    await cross_check(1, inspection=True, retry=True)
    await write(a, "task.first", id=r, decision="accept", reason="尺寸合格")
    await cross_check(1)
    await write(a, "task.report", id=r, quantity=1)
    d = await workspace(a)
    report = by_id(d["tasks"], r)["records"][0]["id"]
    await write(a, "task.act", id=f, action="claim")
    assert (
        await write(a, "task.correct", id=r, reportId=report, quantity=0, reason="重做", expected=409)
        == "correction_locked"
    )
    assert (
        await write(a, "order.adjust", id=oid, action="cancel", reason="取消", expected=409) == "batch_locked"
    )


async def test_import_preflight_and_atomic_net_stock(site):
    _, a = site
    data = (
        "规格编号,规格名称,类别,单位,实物编号,数量,存放位置,来源\n"
        "M1,毛坯,材料与毛坯,件,BL-001,20,库A,来料\n"
        "M1,毛坯,材料与毛坯,件,BL-002,10,库B,来料"
    )
    cmd = dict(target="resources", csvText=data)
    response = await checked(a.post(SHOP + "/imports/check", json=dict(kind="directory.import", **cmd)))
    assert not any(x["problem"] for x in response["rows"])
    assert not (await workspace(a))["resources"]
    await write(a, "directory.import", **cmd)
    assert await write(a, "directory.import", **cmd, expected=409) == "csv_conflict"
    assert (
        await write(
            a, "directory.import", target="resources", csvText=data.replace("BL-001", "NEW"), expected=409
        )
        == "csv_conflict"
    )
    state = await workspace(a)
    assert len(state["resources"]) == 1
    spec = state["resources"][0]
    assert len(spec["assets"]) == 2
    aid = next(x["id"] for x in spec["assets"] if x["code"] == "BL-001")
    item = await write(
        a,
        "directory.import",
        target="products",
        csvText="产品编号,产品名称,图号,材料,客户,分类\nA1,挡圈,A1-00,45钢,客户A,",
    )
    st = await write(a, "station.save", **STATION)
    v = await publish(
        a,
        item,
        "A",
        [dict(name="铣", stationId=st, requirements=[dict(resourceId=spec["id"], perPiece=True)])],
    )
    line = await order_line(a, item, 17)
    await write(a, "batch.dispatch", versionId=v, number="B", lineId=line, quantity=17)
    t = (await workspace(a))["tasks"][0]["id"]
    await write(a, "task.act", id=t, action="claim")
    await write(a, "task.use", id=t, assetId=aid, quantity=20)
    await write(a, "task.report", id=t, quantity=17)
    use = (await workspace(a))["tasks"][0]["uses"][0]
    refund = dict(id=t, usageId=use["id"], reason="余料")
    assert await write(a, "task.refund", quantity=4, expected=409, **refund) == "stock_reserved"
    await write(a, "task.refund", quantity=3, **refund)
    result = await workspace(a)
    assert result["tasks"][0]["uses"][0]["quantity"] == 17
    asset = by_id(result["resources"][0]["assets"], aid)
    assert asset["balance"] == 3 and [x["quantity"] for x in asset["moves"]] == [3, -20, 20]
    await write(a, "stock.count", id=aid, balance=4, reason="核对库位")
    assert by_id((await workspace(a))["resources"][0]["assets"], aid)["balance"] == 4


async def test_workspace_index_paging_scope_and_revision(site):
    app, admin = site
    oid, _, _, _, tasks = await operations(admin)
    await finish(admin, tasks[0], 20)
    # Same private fixture generator as the optional throughput run.
    from release_capacity import fill

    await fill(app, 13)
    path = SHOP + "/workspace?catalog=compact&operations=index"
    detail = SHOP + "/operations/page"
    full = await workspace(admin)
    data = await checked(admin.get(path))
    assert len(data["tasks"]) == 39 and data["productionIndex"]["pageSize"] == 36
    lot = by_id(data["orders"], oid)["items"][0]["batches"][0]
    assert lot["taskKeys"] == tasks and "tasks" not in lot
    query = {"revision": data["revision"], "orderIds": [oid]}
    other = await checked(admin.get(path, headers={"Accept-Encoding": "identity"}))
    assert other["orders"] == data["orders"]
    page = await checked(admin.post(detail, json=query))
    assert page["orders"] == [by_id(full["orders"], oid)]
    assert page["tasks"] == [by_id(full["tasks"], tid) for tid in tasks]
    await checked(admin.post(detail, json={**query, "orderIds": [oid, oid]}), 422)
    await checked(admin.post(detail, json={**query, "orderIds": [str(i) for i in range(37)]}), 422)
    async with http(app) as limited:
        sid = by_id(data["tasks"], tasks[1])["stationId"]
        await person(app, admin, limited, ["operator"], [sid])
        local = await checked(limited.get(path))
        assert "orders" not in local and len(local["tasks"]) == 13
        restricted = await checked(limited.post(detail, json={**query, "revision": local["revision"]}))
        assert "orders" not in restricted and [t["id"] for t in restricted["tasks"]] == tasks[1:2]
        assert not restricted["tasks"][0]["records"]
        await checked(admin.post(detail, json=query), 409)


async def test_snapshot_rotation_keeps_foreign_files_and_stops_on_tamper(site, tmp_path):
    app, a = site
    await operations(a)
    db = app.state.database
    out = tmp_path / "rotation"
    today = date(2026, 7, 8)
    for offset in (0, 1):
        rotate(db, out, days=2, today=today + timedelta(days=offset))
    folder = next(out.iterdir())
    foreign = folder / "2020-03-01.sqlite3"
    foreign.write_text("manual")
    rotate(db, out, days=2, today=today + timedelta(days=2))
    assert not (folder / "2026-07-08.sqlite3").exists()
    assert foreign.read_text() == "manual"
    latest = folder / "2026-07-10.sqlite3"
    before = latest.stat().st_mtime_ns
    rotate(db, out, days=2, today=today + timedelta(days=2))
    assert latest.stat().st_mtime_ns == before
    latest.write_bytes(b"damaged")
    with pytest.raises(SnapshotError, match="checksum"):
        rotate(db, out, days=2, today=today + timedelta(days=2))
    assert (folder / "2026-07-09.sqlite3").is_file()


@pytest.mark.skipif(
    not os.getenv("MINIMOM_TEST_RELEASE_URL"), reason="requires a separate PostgreSQL database"
)
async def test_release_postgres():
    url = make_url(os.environ["MINIMOM_TEST_RELEASE_URL"])
    assert url.drivername == "postgresql+asyncpg" and (url.database or "").startswith("minimom_test_")
    assert not url.host or url.host in {"127.0.0.1", "localhost"}
    assert "host" not in url.query or str(url.query["host"]).startswith("/")
    app = create_app(Settings(database_url=SecretStr(url.render_as_string(hide_password=False))))
    async with app.router.lifespan_context(app):
        await app.state.database.migrate()
        async with http(app) as admin:
            await setup(admin)
            await test_return_to_previous_step_and_replace_one_scrap((app, admin))
