"""Exercise the wall display against real service accounts and manufacturing commands."""

import json
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

from sqlalchemy import update
from test_areas import login, two_shops, workflow
from test_devices import channel, machine, sample, send
from test_factory import BASE, SECRET, SHOP, STAFF, checked, http, me, workspace, write
from test_factory import site as site
from test_release import operations

from minimom.factory.tables import Trace

WALL = SHOP + "/wallboard"


async def test_display_is_exclusive_scoped_and_revocable(site):
    app, admin = site
    a, b, s, _ = await two_shops(admin)
    base = dict(name="A 区电视", login="tv01", code="TV1", password=SECRET)
    scope = dict(areaId=a, roles=["display"], stationIds=[s])
    for fields in (
        dict(roles=["operator", "display"], stationIds=None),
        dict(assignments=[scope, dict(areaId=b, roles=["owner"], stationIds=None)]),
    ):
        assert await write(admin, "person.save", expected=422, **base, **fields) == "display_exclusive"
    pid = await write(admin, "person.save", **base, assignments=[scope])
    async with http(app) as tv:
        await checked(tv.get(WALL), 401)
        user = await login(tv, "tv01")
        assert user["grants"] == ["wallboard.read"]
        payload = await checked(tv.get(WALL))
        assert [row["code"] for row in payload["stations"]] == ["CNC-01"]
        assert payload["areas"] == [
            {"id": a, "name": (await workspace(admin))["areas"][0]["name"], "full": False}
        ]
        assert not payload["wide"] and payload["delivery"] is None
        assert b not in json.dumps(payload)
        await checked(tv.get(WALL, params={"areaId": b}), 403)
        await checked(tv.get(WALL, params={"unknown": "1"}), 422)
        await checked(tv.get(WALL, params=[("areaId", a), ("areaId", a)]), 422)
        for path in (SHOP + "/workspace", SHOP + "/stations", BASE + "/capabilities"):
            await checked(tv.get(path), 403)
        await write(tv, "station.template", expected=403, revision=0)
        await write(admin, "person.status", id=pid, active=False)
        await checked(tv.get(WALL), 401)


async def test_signal_freshness_has_no_effect_on_jobs(site, monkeypatch):
    app, admin = site
    sid, aid, _ = await machine(admin)
    auth = await channel(admin, sid, aid)
    async with http(app) as gateway:
        await checked(send(gateway, auth, sample(1, rpm=6200, program="Secret-Program")))
    first = await checked(admin.get(WALL))
    station = first["stations"][0]
    assert station["signal"]["state"] == "running" and station["signal"]["rpm"] == 6200
    assert not station["counts"] and station["progress"] is None
    assert "Secret-Program" not in json.dumps(first) and "SN15" not in json.dumps(first)
    monkeypatch.setattr(
        "minimom.factory.wallboard.time_ns", lambda: station["signal"]["expiresAt"] * 1_000_000
    )
    stale = (await checked(admin.get(WALL)))["stations"][0]["signal"]
    assert stale["quality"] == "stale" and stale["state"] == "unknown" and "rpm" not in stale


async def test_history_only_completed_scoped_buckets_and_gaps(site, monkeypatch):
    app, admin = site
    sid, aid, _ = await machine(admin)
    auth = await channel(admin, sid, aid)
    clock = int(datetime.now(UTC).timestamp()) // 10 * 10
    monkeypatch.setattr("minimom.factory.wallboard.time_ns", lambda: (clock + 2) * 1_000_000_000)

    def event(i, offset, mode):
        stamp = datetime.fromtimestamp(clock + offset, UTC).isoformat()
        return dict(seq=i, state=mode, capturedAt=stamp)

    async with http(app) as sender:
        await checked(
            send(
                sender,
                auth,
                event(1, -601, "alarm"),
                {**event(2, -600, "idle"), "rpm": 0},
                {**event(3, -50, "running"), "rpm": 1210},
                event(4, -40, "offline"),
                {**event(5, -30, "alarm"), "rpm": 200},
                {**event(6, -22, "running"), "rpm": 600},
                {**event(7, -10, "unknown"), "rpm": 700},
                {**event(8, 0, "running"), "rpm": 1750},
            )
        )
    page = await checked(admin.get(WALL))
    assert page["historyEnd"] == clock * 1000
    assert page["stations"][0]["history"] == "I" + "." * 54 + "ROA.."
    assert page["stations"][0]["speed"] == [0] + [None] * 54 + [1210, None, 400, None, None]
    assert page["stations"][0]["signal"]["state"] == "running"
    assert auth[0] not in json.dumps(page)


async def test_wallboard_order_visibility_and_handoff_for_both_sides(site):
    app, admin = site
    a, b, q, _, _ = await workflow(admin)
    await write(admin, "factory.save", name="长河精工", handoffMode="strict")
    await write(admin, "person.save", **{**STAFF, "roles": ["display"], "stationIds": None})
    async with http(app) as tv, http(app) as operator:
        await login(tv, STAFF["login"])
        await login(operator, "w1", a)
        task = (await workspace(operator))["tasks"][0]["id"]
        await write(operator, "task.act", id=task, action="claim")
        await write(operator, "task.report", id=task, quantity=12)
        current = await checked(tv.get(WALL))
        assert current["delivery"]["open"] == 1 and current["wide"]
        assert current["stations"][0]["progress"] == {"done": 12, "quantity": 20, "kind": "running"}
        assert current["output"][-1]["reported"] == 12
        assert len(current["output"]) == 7
        assert (await checked(operator.get(WALL)))["delivery"] is None
        await write(operator, "task.report", id=task, quantity=8)
        shared = await checked(tv.get(WALL))
        assert shared["transfers"] == [dict(state="pending", source="CNC-01", target="CNC-02", count=1)]
        for sensitive in ("联轴器", "订单客户保密", "不可见备注", "MO-01", "LOT-001", "陈师傅", "粗车", task):
            assert sensitive not in json.dumps(shared, ensure_ascii=False)
        limited = await checked(tv.get(WALL, params={"areaId": b}))
        assert limited["transfers"] == [dict(state="pending", source=None, target="CNC-02", count=1)]
        assert limited["stations"][0]["counts"] == {"queued": 1}
        assert limited["delivery"] is None and limited["output"][-1]["reported"] == 0
        assert not (await checked(tv.get(WALL, params={"areaId": q})))["transfers"]
        assert (await checked(operator.get(WALL)))["transfers"][0]["target"] is None
        assert (await me(tv))["stationIds"] is None


async def test_correction_on_next_business_day_keeps_negative_output(site):
    app, admin = site
    _, _, _, _, (sid, *_) = await operations(admin)
    await write(admin, "task.act", id=sid, action="claim")
    await write(admin, "task.report", id=sid, quantity=15)
    record = next(t for t in (await workspace(admin))["tasks"] if t["id"] == sid)["records"][0]
    await write(admin, "task.correct", id=sid, reportId=record["id"], quantity=12, reason="多报三件")
    identity = (await me(admin))["workshop"]
    day = datetime.fromisoformat(identity["businessDate"]).replace(tzinfo=ZoneInfo(identity["timeZone"]))
    midnight = int(day.timestamp())
    # Place the fixture events on opposite sides of local midnight (same UTC day in Shanghai).
    async with app.state.database.transaction() as db:
        for action, at in [("report", midnight - 1), ("report.correct", midnight)]:
            await db.execute(
                update(Trace).where(Trace.task_id == sid, Trace.action == action).values(recorded_at=at)
            )
    result = await checked(admin.get(WALL))
    assert [r["reported"] - r["corrected"] for r in result["output"]] == [0, 0, 0, 0, 0, 15, -3]
    current = next(i for i in result["stations"] if i["code"] == "R01")
    assert current["progress"] == {"kind": "running", "done": 12, "quantity": 20}
    assert current["week"] == {"reported": 15, "corrected": 3}


async def test_display_lifetime_is_explicit_and_not_renewed_by_reads(site, monkeypatch):
    from minimom.identity import service

    app, admin = site
    area, _, sid, _ = await two_shops(admin)
    await write(
        admin,
        "person.save",
        name="电视",
        code="D01",
        login="display01",
        password=SECRET,
        assignments=[dict(areaId=area, roles=["display"], stationIds=[sid])],
    )
    monkeypatch.setattr(
        app.state,
        "settings",
        app.state.settings.model_copy(update={"session_minutes": 5, "display_session_minutes": 540}),
    )
    start = service.now()
    monkeypatch.setattr(service, "now", lambda: start)
    async with http(app) as tv, http(app) as other:
        for client, username, seconds in ((tv, "display01", 32400), (other, "admin", 300)):
            response = await client.post(
                BASE + "/account/login", json={"login": username, "password": SECRET}
            )
            assert response.status_code == 204
            assert f"Max-Age={seconds};" in response.headers["set-cookie"]
            await me(client)
            await checked(client.get(WALL))
        monkeypatch.setattr(service, "now", lambda: start + 301)
        await checked(other.get(WALL), 401)
        await checked(tv.get(WALL))
        monkeypatch.setattr(service, "now", lambda: start + 32400)
        await checked(tv.get(WALL), 401)
