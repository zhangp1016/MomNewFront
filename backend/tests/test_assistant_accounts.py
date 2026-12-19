"""The assistant never needs real credentials or a network connection in this suite."""

import asyncio
import json
import sqlite3
from contextlib import closing
from datetime import datetime
from zoneinfo import ZoneInfo

import httpx
from sqlalchemy import func, select, update
from test_factory import ADMIN, BASE, SECRET, SHOP, STAFF, STATION, checked, http, me, workspace, write
from test_factory import site as _site
from test_model_planner import ASK, USAGE, plan
from test_workbench import person

from minimom.conversations import LIFETIME, purge
from minimom.factory.tables import AssistantCredential, AssistantService, AssistantTurn
from minimom.identity.tables import Audit, now
from minimom.snapshot import snapshot

site = _site
ROOT = SHOP + "/assistant"
PREF = ROOT + "/preferences"
CHAT = ROOT + "/history"
SERVICE = ROOT + "/service"
TURN = {
    "title": "MO-0249 · 核对交付",
    "anchor": {"orderId": "ord", "objectCode": "MO-0249", "drawing": "B"},
    "question": "还能交多少件？",
    "snapshot": {"title": "分图版可交", "rows": [{"label": "B", "value": "8 件"}]},
}
TEST = {
    "revision": "environment",
    "mode": "intranet",
    "keyAction": "replace",
    "apiKey": "test-only-opaque-demo",
    "url": "http://127.0.0.1:11434/v1/chat/completions",
    "model": "mock-1",
    "daily": 50,
    "perMinute": 12,
}


async def test_personal_only_history_preferences_remove_and_expiry(site):
    app, admin = site
    async with http(app) as other:
        await person(app, admin, other, ["operator"], [])
        initial = (await workspace(admin))["revision"]
        assert (await checked(admin.get(PREF)))["manager"]
        assert not (await checked(other.get(PREF)))["manager"]
        data = {"temporary": True, "pins": ["tasks", "stations"]}
        await checked(other.post(PREF, json=data))
        await checked(other.post(PREF, json={**data, "pins": ["tasks", "tasks"]}), 422)
        assert not (await checked(admin.get(PREF)))["temporary"]
        await checked(other.get(SERVICE), 403)
        await checked(other.post(SERVICE + "/test", json=TEST), 403)
        first = await checked(other.post(CHAT + "/turn", json=TURN))
        path = CHAT + "/" + first["id"]
        await checked(admin.get(path), 404)
        await checked(admin.post(path + "/delete", json={"revision": 1}), 404)
        assert not (await checked(admin.post(CHAT + "/search", json={})))["items"]
        await checked(
            other.post(
                CHAT + "/turn", json={**TURN, "threadId": first["id"], "revision": 1, "question": "待检呢？"}
            )
        )
        await checked(other.post(path + "/rename", json={"revision": 1, "title": "旧"}), 409)
        await checked(other.post(path + "/rename", json={"revision": 2, "title": "首检"}))
        for term in ("首检", "MO-0249", "还能交", "待检", "分图版"):
            assert len((await checked(other.post(CHAT + "/search", json={"term": term})))["items"]) == 1
        assert len((await checked(other.get(path)))["turns"]) == 2
        assert (await workspace(admin))["revision"] == initial
        async with app.state.database.transaction() as db:
            await db.execute(
                update(AssistantTurn).where(AssistantTurn.sequence == 1).values(recorded_at=now() - LIFETIME)
            )
        assert len((await checked(other.get(path)))["turns"]) == 1
        await purge(app.state.database)
        await checked(other.post(path + "/delete", json={"revision": 3}))
        await checked(other.get(path), 404)
        async with app.state.database.sessions() as db:
            assert not await db.scalar(select(AssistantTurn))


async def test_scope_change_and_training_hide_all_messages(site):
    app, admin = site
    sid = await write(admin, "station.save", **STATION)
    async with http(app) as other:
        user = await person(app, admin, other, ["operator"], [sid])
        first = await checked(other.post(CHAT + "/turn", json=TURN))
        await write(admin, "person.save", id=user["id"], **{**STAFF, "stationIds": [], "roles": ["operator"]})
        await checked(
            other.post(
                BASE + "/account/login",
                json={"workshop": "main", "login": STAFF["login"], "password": SECRET},
            ),
            204,
        )
        await me(other)
        assert not (await checked(other.post(CHAT + "/search", json={})))["items"]
        await checked(other.get(CHAT + "/" + first["id"]), 404)
    await checked(
        admin.post(CHAT + "/turn", json={**TURN, "snapshot": {"title": "preview", "links": []}}), 422
    )
    await checked(admin.post(CHAT + "/turn", json={**TURN, "question": "apiKey: secret-example"}), 422)
    app.state.training = True
    await checked(admin.post(CHAT + "/turn", json=TURN), 403)
    await checked(admin.get(SERVICE), 403)
    await checked(admin.post(PREF, json={"temporary": False, "pins": []}), 403)


async def test_continuation_conflict_and_session_ownership(site):
    app, admin = site
    first = await checked(admin.post(CHAT + "/turn", json=TURN))
    data = {**TURN, "threadId": first["id"], "revision": 1}
    replies = await asyncio.gather(*(admin.post(CHAT + "/turn", json=data) for _ in range(2)))
    assert sorted(r.status_code for r in replies) == [200, 409]
    async with http(app) as second:
        await checked(second.post(BASE + "/account/login", json=ADMIN), 204)
        await checked(second.post(CHAT + "/search", json={}), 428)
        await me(second)
        assert len((await checked(second.get(CHAT + "/" + first["id"])))["turns"]) == 2
        await checked(second.post(CHAT.replace("main", "other") + "/search", json={}), 403)


async def test_config_probe_consent_rotation_and_stop(site):
    app, admin = site
    calls = []

    def handle(request):
        calls.append((request.headers.get("authorization"), json.loads(request.content)))
        return plan() if len(calls) != 3 else plan("device.control")

    app.state.model_transport = httpx.MockTransport(handle)
    info = await checked(admin.get(SERVICE))
    assert info["mode"] == "off" and not info["canExternal"]
    await checked(
        admin.post(SERVICE + "/test", json={**TEST, "url": "https://10.0.0.2/chat/completions"}), 422
    )
    await checked(
        admin.post(SERVICE + "/test", json={**TEST, "mode": "deepseek", "url": "", "external": True}), 403
    )
    await checked(admin.post(SERVICE + "/apply", json={"revision": "environment", "testId": "expired"}), 409)
    assert not calls
    ticket = await checked(admin.post(SERVICE + "/test", json=TEST))
    assert (await workspace(admin))["assistant"]["mode"] == "client-rules"
    apply = {"revision": "environment", "testId": ticket["testId"]}
    async with http(app) as second:
        await checked(second.post(BASE + "/account/login", json=ADMIN), 204)
        await me(second)
        await checked(second.post(SERVICE + "/apply", json=apply), 409)
    saved = await checked(admin.post(SERVICE + "/apply", json=apply))
    await checked(admin.post(SERVICE + "/apply", json=apply), 409)
    cap = (await workspace(admin))["assistant"]
    assert cap["mode"] == "intranet" and saved["revision"] == cap["revision"]
    assert (await checked(admin.get(SERVICE)))["hasKey"]
    payload = {"question": "客户甲的 SO-123 机床状态", "consent": "intranet", "revision": cap["revision"]}
    await checked(admin.post(ASK, json={**payload, "revision": "outdated"}), 409)
    assert (await checked(admin.post(ASK, json=payload)))["operation"] == "listStations"
    assert calls[1][0] == "Bearer " + TEST["apiKey"] and "SO-123" not in str(calls)
    new = {**TEST, "revision": cap["revision"], "apiKey": "mock-replacement"}
    await checked(admin.post(SERVICE + "/test", json=new), 422)
    assert (await checked(admin.get(SERVICE)))["revision"] == saved["revision"]
    ticket = await checked(admin.post(SERVICE + "/test", json=new))
    revision = (
        await checked(
            admin.post(SERVICE + "/apply", json={"revision": saved["revision"], "testId": ticket["testId"]})
        )
    )["revision"]
    await checked(admin.post(ASK, json=payload), 409)
    await checked(admin.post(ASK, json={**payload, "revision": revision}))
    assert calls[-1][0] == "Bearer mock-replacement"
    assert "mock-replacement" not in str(await checked(admin.get(SERVICE)))
    assert "mock-replacement" not in str(await checked(admin.get(USAGE)))
    async with app.state.database.sessions() as db:
        credentials = (await db.scalars(select(AssistantCredential))).all()
        assert len(credentials) == 1 and b"mock-replacement" not in credentials[0].encrypted
        for column in (AssistantService.options, Audit.event):
            assert "mock-replacement" not in str((await db.scalars(select(column))).all())
    await checked(admin.post(SERVICE + "/apply", json={"mode": "off", "revision": revision}))
    assert (await checked(admin.post(ASK, json=payload)))["mode"] == "rules"
    assert len(calls) == 5
    async with app.state.database.sessions() as db:
        assert await db.scalar(select(func.count()).select_from(AssistantCredential)) == 0


async def test_expiring_probe_and_revoked_deployment_override(site):
    app, admin = site
    app.state.model_transport = httpx.MockTransport(lambda request: plan())
    app.state.settings = app.state.settings.model_copy(update={"ai_allow_external": True})
    hosted = {**TEST, "mode": "deepseek", "url": "", "external": True}
    await checked(admin.post(SERVICE + "/test", json={**hosted, "external": False}), 403)
    ticket = await checked(admin.post(SERVICE + "/test", json=hosted))
    apply = {"revision": "environment", "testId": ticket["testId"]}
    async with app.state.database.transaction() as db:
        await db.execute(update(AssistantService).values(changed_at=now() - 302))
    await checked(admin.post(SERVICE + "/apply", json=apply), 409)
    await purge(app.state.database)
    ticket = await checked(admin.post(SERVICE + "/test", json=hosted))
    await checked(admin.post(SERVICE + "/apply", json={**apply, "testId": ticket["testId"]}))
    assert (await workspace(admin))["assistant"]["mode"] == "deepseek"
    app.state.settings = app.state.settings.model_copy(update={"ai_allow_external": False})
    assert (await workspace(admin))["assistant"]["mode"] == "client-rules"


async def test_search_date_and_provider_failures_do_not_expose_private_input(site):
    app, admin = site
    ident = await me(admin)
    item = await checked(admin.post(CHAT + "/turn", json=TURN))
    day = datetime.fromtimestamp(item["updatedAt"], ZoneInfo(ident["workshop"]["timeZone"])).date()
    await checked(admin.post(CHAT + "/search", json={"day": "1999-02-30"}), 422)
    assert not (await checked(admin.post(CHAT + "/search", json={"day": "1999-02-28"})))["items"]
    found = await checked(admin.post(CHAT + "/search", json={"day": day.isoformat(), "term": "0249"}))
    assert [row["id"] for row in found["items"]] == [item["id"]]
    app.state.model_transport = httpx.MockTransport(lambda req: httpx.Response(401, text=TEST["apiKey"]))
    response = await checked(admin.post(SERVICE + "/test", json=TEST), 422)
    assert response["error"]["code"] == "model_authorization" and TEST["apiKey"] not in str(response)
    assert (await checked(admin.get(SERVICE)))["mode"] == "off"
    assert (await checked(admin.get(USAGE)))["attempts"][0]["status"] == "test_failed"


async def test_removing_a_key_never_carries_it_to_a_new_host_or_account(site):
    app, admin = site
    sent = []

    def answer(req):
        sent.append(req.headers.get("authorization"))
        return plan()

    app.state.model_transport = httpx.MockTransport(answer)

    async def activate(options):
        tested = await checked(admin.post(SERVICE + "/test", json=options))
        saved = await checked(
            admin.post(SERVICE + "/apply", json={"revision": options["revision"], "testId": tested["testId"]})
        )
        return saved["revision"]

    base = await activate(TEST)
    keep = {**TEST, "revision": base, "keyAction": "keep", "model": "second"}
    del keep["apiKey"]
    await checked(
        admin.post(SERVICE + "/test", json={**keep, "url": "http://127.0.0.1:4200/chat/completions"}), 422
    )
    new = await activate(keep)
    latest = await activate({**keep, "revision": new, "keyAction": "clear"})
    assert not (await checked(admin.get(SERVICE)))["hasKey"]
    await checked(admin.post(ASK, json={"question": "设备状态", "consent": "intranet", "revision": latest}))
    assert sent == ["Bearer " + TEST["apiKey"], "Bearer " + TEST["apiKey"], None, None]
    async with app.state.database.sessions() as db:
        assert await db.scalar(select(func.count()).select_from(AssistantCredential)) == 0


async def test_backup_keeps_personal_turns_and_active_cipher_but_no_login_or_probe(site, tmp_path):
    app, admin = site
    app.state.model_transport = httpx.MockTransport(lambda _: plan())
    ticket = await checked(admin.post(SERVICE + "/test", json=TEST))
    row = await checked(
        admin.post(SERVICE + "/apply", json={"revision": "environment", "testId": ticket["testId"]})
    )
    pending = await checked(
        admin.post(
            SERVICE + "/test", json={**TEST, "revision": row["revision"], "apiKey": "unused-candidate"}
        )
    )
    await checked(admin.post(CHAT + "/turn", json=TURN))
    archive = tmp_path / "archive.db"
    await asyncio.to_thread(snapshot, app.state.database, archive)
    with closing(sqlite3.connect(archive)) as db:
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
        assert db.execute("SELECT count(*) FROM login_sessions").fetchone() == (0,)
        assert db.execute("SELECT question FROM assistant_turns").fetchone() == (TURN["question"],)
        assert db.execute("SELECT id,slot FROM assistant_services").fetchall() == [
            (ticket["testId"], "active")
        ]
        assert db.execute("SELECT service_id FROM assistant_credentials").fetchall() == [(ticket["testId"],)]
    assert TEST["apiKey"].encode() not in archive.read_bytes()
    assert not archive.with_suffix(".assistant.key").exists()
    # Purging a pending probe from the backup must not invalidate the admin's live test.
    await checked(
        admin.post(SERVICE + "/apply", json={"revision": row["revision"], "testId": pending["testId"]})
    )
