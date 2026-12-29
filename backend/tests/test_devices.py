"""HTTP-level pilot commissioning. No machine, cloud, or existing manufacturing database required."""

import asyncio
import hashlib
import json
from time import time
from uuid import uuid4

from sqlalchemy import select
from test_areas import choose, two_shops
from test_factory import BASE, SHOP, STATION, checked, http, me, workspace, write
from test_factory import site as _site
from test_workbench import PRODUCT, encode, order_line, person, publish

from minimom.factory.observations import timestamp
from minimom.factory.programs import compare_bytes
from minimom.factory.tables import MachineChannel, ProgramIssue

pilot = _site
PATH = BASE + "/device-observations"
RESOURCE = dict(code="VM", name="立加", type="machine", unit="台", stationType="mill")
ASSET = dict(code="M-1", source="验收", location="A")
PROGRAM = b"%\n(approved file for comparison only)\n%"


async def machine(a):
    sid = await write(a, "station.save", **STATION)
    spec = await write(a, "resource.save", **RESOURCE)
    aid = await write(a, "asset.save", **ASSET, resourceId=spec, stationId=sid)
    return sid, aid, spec


async def envelope(a, kind, **fields):
    return dict(
        command={"kind": kind, **fields}, revision=(await workspace(a))["revision"], nonce=uuid4().hex
    )


async def channel(a, sid, aid):
    payload = await envelope(
        a,
        "device.open",
        stationId=sid,
        assetId=aid,
        source="网关一",
        serial="SN15",
        controller="通用",
        staleSeconds=15,
    )
    receipt = await checked(a.post(SHOP + "/commands", json=payload))
    key = receipt["observationKey"]
    repeated = await checked(a.post(SHOP + "/commands", json=payload))
    assert repeated["replay"] and "observationKey" not in repeated
    assert key not in json.dumps(await workspace(a))
    return receipt["id"], key


def sample(seq, seconds=0, state="running", **fields):
    return dict(seq=seq, capturedAt=timestamp(int((time() + seconds) * 1000)), state=state, **fields)


def send(client, auth, *samples):
    return client.post(
        PATH,
        headers={"Authorization": f"Bearer {auth[1]}"},
        json={"channelId": auth[0], "samples": list(samples)},
    )


async def panel(a, sid):
    return await checked(a.get(SHOP + "/devices", params={"stationId": sid}))


async def test_service_log_follows_installed_asset_and_does_not_imply_a_channel_or_stock_move(pilot):
    app, a = pilot
    sid, aid, spec = await machine(a)
    args = dict(stationId=sid, assetId=aid, note="清洁导轨")
    assert (await panel(a, sid))["service"]["entries"] == []
    await write(a, "device.service", category="plan", nextDue="2000-01-01", expected=422, **args)
    await write(a, "device.service", category="replace", expected=422, **args)
    await write(a, "device.service", category="check", nextDue="2099-01-01", expected=422, **args)
    await write(a, "device.service", category="plan", nextDue="2099-01-01", **args)
    nonce = uuid4().hex
    change = dict(category="replace", tool="T06", nonce=nonce, **args)
    key = await write(a, "device.service", **change)
    assert await write(a, "device.service", **change) == key
    before = await panel(a, sid)
    assert before["channel"] is None and before["samples"] == []
    log = before["service"]
    assert log["nextDue"] == "2099-01-01" and len(log["entries"]) == 2
    assert log["lastReplacement"] == {"tool": log["entries"][0]["tool"], "at": log["entries"][0]["at"]}
    assert log["entries"][0]["tool"] == "T06" and log["entries"][0]["id"] == key
    async with http(app) as staff:
        await person(app, a, staff, ["operator"], [sid])
        await write(staff, "device.service", category="check", expected=403, **args)
        assert (await panel(staff, sid))["service"]["entries"] == log["entries"]
    await write(a, "device.service", category="service", **args)
    after = (await panel(a, sid))["service"]
    assert after["nextDue"] is None
    assert after["lastReplacement"] == log["lastReplacement"]
    await write(a, "asset.save", id=aid, **ASSET, resourceId=spec, stationId=None)
    assert (await panel(a, sid))["service"] is None
    other = await write(a, "asset.save", **{**ASSET, "code": "M-2"}, resourceId=spec, stationId=sid)
    await write(a, "device.service", category="check", expected=409, **args)
    fresh = (await panel(a, sid))["service"]
    assert fresh["assetId"] == other and fresh["entries"] == []


async def test_isolate_replay_before_any_machine_and_strict_ingest(pilot):
    app, a = pilot
    samples = [sample(5, -4, rpm=1300), sample(4, -5, rpm=0)]
    timeline = await checked(a.post(SHOP + "/device-replay", json={"samples": [*samples, samples[0]]}))
    assert timeline["mode"] == "replay" and timeline["duplicates"] == 1
    assert timeline["samples"] == samples[::-1]
    assert (await workspace(a))["revision"] == 0
    sid, aid, spec = await machine(a)
    auth = await channel(a, sid, aid)
    async with http(app) as sender:
        await checked(send(a, auth, *samples), 403)
        await checked(send(sender, (auth[0], "0" * 64), *samples), 401)
        await checked(send(sender, ("missing", auth[1]), *samples), 401)
        for bad in [
            sample(1, 100),
            sample(1, -90000),
            sample(1, command="stop"),
            sample(2, rpm=-1),
            sample(3, state="offline", rpm=0),
            sample(3, captured="missing"),
        ]:
            await checked(send(sender, auth, bad), 422)
        assert not (await panel(a, sid))["samples"]
        rev = (await workspace(a))["revision"]
        first, second = await asyncio.gather(*[checked(send(sender, auth, *samples)) for _ in range(2)])
        assert first["accepted"] + second["accepted"] == 2
        assert first["duplicates"] + second["duplicates"] == 2
        assert (await checked(send(sender, auth, sample(1, -55))))["late"] == 1
        await checked(send(sender, auth, sample(11), {**samples[0], "rpm": 10}), 409)
        result = await panel(a, sid)
        assert result["revision"] == rev and len(result["samples"]) == 3
        assert result["samples"][-1] == samples[0]
        item = (await checked(a.get(SHOP + "/stations")))["items"][0]
        assert (
            item["state"] == "running"
            and item["quality"] == "valid"
            and item["capturedAt"] == samples[0]["capturedAt"]
        )
        assert (await workspace(a))["stations"][0]["state"] == "running"
        await checked(a.post(SHOP + "/device-replay", json={"samples": [sample(111, state="offline")]}))
        assert (await panel(a, sid))["samples"] == result["samples"]
        path = SHOP + "/device-history"
        options = dict(stationId=sid, channelId=auth[0], anchor=int(time() * 1000))
        data = await checked(a.get(path, params=options))
        assert data["mode"] == "history" and data["samples"] == result["samples"]
        await checked(a.get(path, params=dict(options, channelId="other")), 409)
        await checked(a.get(path, params=dict(options, anchor=0)), 422)
        await checked(a.get(path, params=dict(options, extra="forbidden")), 422)
        await checked(send(sender, auth, sample(100, state="offline")))
        assert (await panel(a, sid))["stations"][0]["quality"] == "offline"
        await write(a, "asset.save", **ASSET, id=aid, resourceId=spec, stationId=None)
        await checked(send(sender, auth, sample(101)), 401)
        assert (await panel(a, sid))["channel"] is None
        async with app.state.database.sessions() as db:
            old = await db.get(MachineChannel, auth[0])
            assert old.revoked_at and not old.token_hash
        await write(a, "asset.save", **ASSET, id=aid, resourceId=spec, stationId=sid)
        newkey = await channel(a, sid, aid)
        await checked(send(sender, newkey, sample(1, -40)), 200)
        state = (await panel(a, sid))["stations"][0]
        assert state["quality"] == "stale" and state["state"] == "unknown"
        await write(a, "device.close", id=newkey[0])
        await checked(send(sender, newkey, sample(4)), 401)


async def test_readings_history_and_case_access_follow_selected_workshop(pilot):
    app, admin = pilot
    first, second, sid, other = await two_shops(admin)
    spec = await write(admin, "resource.save", **RESOURCE)
    aid = await write(admin, "asset.save", **ASSET, resourceId=spec, stationId=sid)
    await me(admin)
    auth = await channel(admin, sid, aid)
    async with http(app) as gateway:
        await checked(send(gateway, auth, sample(1, -5, rpm=1550)))
    case = await write(admin, "guard.report", stationId=sid, category="sensor", note="一车间传感器")
    maintenance = dict(stationId=sid, assetId=aid, category="check", note="一车间检查结果")
    await write(admin, "device.service", **maintenance)
    scope = (await choose(admin, first))["scopeRevision"]
    history = dict(stationId=sid, channelId=auth[0], anchor=int(time() * 1000))
    assert (await panel(admin, sid))["samples"][0]["rpm"] == 1550
    await choose(admin, second)
    assert not (await workspace(admin))["channels"]
    assert [row["id"] for row in (await checked(admin.get(SHOP + "/devices")))["stations"]] == [other]
    await checked(admin.get(SHOP + "/devices", params={"stationId": sid}), 403)
    await checked(admin.get(SHOP + "/device-history", params=history), 403)
    await checked(admin.get(SHOP + "/devices", headers={"X-MiniMOM-Scope": scope}), 403)
    await write(admin, "guard.act", id=case, action="request", note="越范围", expected=403)
    await write(admin, "device.close", id=auth[0], expected=403)
    await write(admin, "device.service", expected=403, **maintenance)
    assert (await panel(admin, other)).get("service") is None
    await choose(admin, first)
    assert (await panel(admin, sid))["incidents"][0]["state"] == "open"
    assert (await checked(admin.get(SHOP + "/device-history", params=history)))["samples"][0]["rpm"] == 1550


async def test_incident_evidence_human_actions_and_feedback_do_not_drive_machine_or_task(pilot):
    app, a = pilot
    sid, aid, _ = await machine(a)
    auth = await channel(a, sid, aid)
    initial = await workspace(a)
    incident = dict(ref="GW-005", source="主轴监测器", policy="M1", category="breakage", detail="疑似断刀")
    signal = dict(ref="GW-005", source="独立采集点", state="stopped")
    async with http(app) as sender:
        await checked(
            send(
                sender,
                auth,
                sample(1, -5, incident=incident, tool="T01", program="O-20"),
                sample(2, -4, incident=incident),
                sample(3, -3, feedback={**signal, "ref": "unrelated"}),
            )
        )
        result = await panel(a, sid)
        assert result["revision"] == initial["revision"] and result["stations"][0]["openCases"] == 1
        (case,) = result["incidents"]
        assert case["evidence"]["sample"]["seq"] == 1 and case["feedback"] is None and case["taskId"] is None
        assert (
            await write(a, "guard.act", id=case["id"], action="close", note="不允许", expected=409)
            == "invalid_state"
        )
        await write(a, "guard.act", id=case["id"], action="request", note="现场核对信号")
        await checked(send(sender, auth, sample(4, -2, feedback=signal, rpm=1800)))
        updated = (await panel(a, sid))["incidents"][0]
        assert updated["state"] == "requested" and updated["feedback"]["contradiction"]
        await checked(send(sender, auth, sample(5, -1, state="idle", feedback=signal)))
        attested = (await panel(a, sid))["incidents"][0]
        assert attested["state"] == "requested" and attested["feedback"]["fresh"]
        assert attested["evidence"]["conflict"]["seq"] == 4
        assert attested["canReplay"]
        await write(a, "guard.act", id=case["id"], action="verify", finding="false_alarm", note="线下复核")
        await write(a, "guard.act", id=case["id"], action="close", note="线下复核")
        assert (await panel(a, sid))["incidents"][0]["events"][-2]["finding"] == "false_alarm"
        assert (await panel(a, sid))["stations"][0]["openCases"] == 0
        await write(a, "guard.report", stationId=sid, category="sensor", note="现场记录")
        assert len((await panel(a, sid))["incidents"]) == 2
        assert (await workspace(a))["tasks"] == initial["tasks"]
    async with http(app) as worker:
        await person(app, a, worker, ["operator"], [sid])
        assert not (await panel(worker, sid))["issues"]
        assert "program" not in (await panel(worker, sid))["samples"][0]
        await write(worker, "guard.act", id=case["id"], action="reopen", note="无权", expected=403)
        await write(worker, "device.close", id=auth[0], expected=403)
        await checked(worker.get(SHOP + "/devices?stationId=unassigned"), 403)


async def prepare(a):
    sid, aid, _ = await machine(a)
    pid = await write(a, "product.save", **PRODUCT)
    fid = await write(
        a,
        "file.upload",
        productId=pid,
        type="program",
        name="fixture.nc",
        version="A",
        content=encode(PROGRAM),
    )
    await me(a)
    vid = await publish(
        a, pid, "A", [dict(name="铣削", stationId=sid, fileIds=[fid], requiredTypes=["program"])]
    )
    line = await order_line(a, pid, 5)
    batch = await write(a, "batch.dispatch", lineId=line, versionId=vid, quantity=5, number="LOT1")
    task = (await workspace(a))["tasks"][0]
    fields = dict(taskId=task["id"], fileId=fid, assetId=aid)
    return sid, fields, pid, batch


async def test_issue_rechecks_hold_scope_return_hash_and_no_overwrite(pilot):
    app, a = pilot
    sid, fields, pid, batch = await prepare(a)
    extra = await write(
        a, "file.upload", productId=pid, type="program", name="extra.nc", version="A", content="QUJD"
    )
    await me(a)
    assert await write(a, "program.issue", **{**fields, "fileId": extra}, expected=409) == "program_scope"
    issue = await write(a, "program.issue", **fields)
    assert await write(a, "program.issue", **fields, expected=409) == "program_pending"
    download = SHOP + "/program-download"
    await write(a, "batch.technical", id=batch, action="hold", note="技术复核")
    await checked(a.post(download, json=await envelope(a, "program.take", id=issue)), 409)
    await write(a, "batch.technical", id=batch, action="release", note="技术复核通过")
    payload = await envelope(a, "program.take", id=issue)
    original = await a.post(download, json=payload)
    assert (
        original.content == PROGRAM
        and original.headers["X-Content-SHA256"] == hashlib.sha256(PROGRAM).hexdigest()
    )
    await checked(a.post(download, json=payload), 409)
    async with http(app) as operator:
        await person(app, a, operator, ["operator"], [sid])
        assert (await panel(operator, sid))["issues"] == []
        await write(operator, "program.act", id=issue, action="receive", note="未领任务", expected=403)
        await write(operator, "task.act", id=fields["taskId"], action="claim")
        await me(operator)
        await checked(operator.post(download, json=await envelope(operator, "program.take", id=issue)), 403)
        await write(operator, "program.act", id=issue, action="receive", note="现场核对实物号")
        await checked(
            operator.post(
                SHOP + "/uploads",
                json=await envelope(
                    operator,
                    "program.return",
                    id=issue,
                    name="fixture.nc",
                    version="A",
                    content=encode(PROGRAM + b"modified"),
                ),
            )
        )
        await checked(operator.get(SHOP + "/program-returns/" + issue), 403)
    item = (await panel(a, sid))["issues"][0]
    assert item["state"] == "different" and item["returned"]["sha256"] != item["target"]["sha256"]
    assert item["comparison"]["firstByte"] == len(PROGRAM) + 1
    assert not item["comparison"]["onlyLineEndings"]
    async with app.state.database.sessions() as db:
        ref = await db.scalar(select(ProgramIssue.return_id).where(ProgramIssue.id == issue))
    await checked(a.get(SHOP + "/files/" + ref), 404)
    assert (await a.get(SHOP + "/program-returns/" + issue)).content == PROGRAM + b"modified"
    assert (await a.get(SHOP + "/files/" + fields["fileId"])).content == PROGRAM
    await write(a, "program.act", id=issue, action="review", note="已隔离差异文件")
    assert (await panel(a, sid))["issues"][0]["state"] == "reviewed"
    archive = await checked(a.get(SHOP + "/product-catalog/" + pid))
    evidence = archive["products"][0]["programIssues"]
    assert len(evidence) == 1
    assert evidence[0]["state"] == "reviewed"
    assert evidence[0]["fileId"] == fields["fileId"]
    assert evidence[0]["taskId"] == fields["taskId"]
    assert "returnId" not in evidence[0] and "target" not in evidence[0]
    assert (await workspace(a))["tasks"][0]["state"] == "running"


async def test_replanning_revokes_unstarted_issue_and_preserves_snapshot(pilot):
    _, a = pilot
    sid, fields, pid, batch = await prepare(a)
    issue = await write(a, "program.issue", **fields)
    another = await publish(a, pid, "B", [dict(name="新工序", stationId=sid)])
    await write(a, "batch.change", id=batch, versionId=another, reason="重新规划")
    await checked(a.post(SHOP + "/program-download", json=await envelope(a, "program.take", id=issue)), 409)
    row = (await panel(a, sid))["issues"][0]
    assert row["state"] == "revoked" and row["target"]["version"] == "A.1"


def test_compare_without_decoding_or_normalizing_nc_files():
    assert compare_bytes(b"\xff", b"\xff") == {"match": True}
    assert compare_bytes(b"A\r\nB", b"A\nB") == {
        "match": False,
        "line": 1,
        "firstByte": 2,
        "onlyLineEndings": True,
    }
    prefix = b"abc\n" * 2048
    assert compare_bytes(prefix + b"A", prefix + b"B")["firstByte"] == 8193
    assert compare_bytes(prefix + b"A", prefix)["line"] == 2049


async def test_issue_expiry_requires_review_and_fresh_issue(pilot):
    app, a = pilot
    sid, fields, _, _ = await prepare(a)
    await write(a, "program.issue", **fields, validHours=0, expected=422)
    issue = await write(a, "program.issue", **fields, validHours=2)
    snapshot = (await panel(a, sid))["issues"][0]
    assert not snapshot["expired"] and snapshot["expiresAt"] > snapshot["createdAt"]
    async with app.state.database.transaction() as db:
        row = await db.get(ProgramIssue, issue)
        row.expires_at = 1
    assert (await panel(a, sid))["issues"][0]["expired"]
    await checked(a.post(SHOP + "/program-download", json=await envelope(a, "program.take", id=issue)), 409)
    await write(a, "program.act", id=issue, action="revoke", note="已核实旧单过期")
    new = await write(a, "program.issue", **fields)
    assert new != issue
    response = await a.post(SHOP + "/program-download", json=await envelope(a, "program.take", id=new))
    assert response.content == PROGRAM
    await write(a, "program.act", id=new, action="receive", note="现场核对")
    await checked(
        a.post(
            SHOP + "/uploads",
            json=await envelope(
                a, "program.return", id=new, name="input.nc", version="A", content=encode(PROGRAM)
            ),
        )
    )
    matched = next(item for item in (await panel(a, sid))["issues"] if item["id"] == new)
    assert matched["state"] == "matched" and matched["comparison"] == {"match": True}
