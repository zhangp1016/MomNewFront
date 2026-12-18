import asyncio
import json

import httpx
import pytest
from pydantic import SecretStr, ValidationError
from sqlalchemy import select
from test_factory import BASE, SHOP, STATION, checked, http, workspace, write
from test_factory import site as _site
from test_workbench import PRODUCT, order_line, person, publish

from minimom.config import Settings
from minimom.factory.tables import AssistantRun
from minimom.model_planner import DEEPSEEK, ChatPlanner

site = _site
ASK = SHOP + "/assistant/ask"
USAGE = SHOP + "/assistant/usage"
LOCAL = "http://127.0.0.1:10243/v1/chat/completions"
KEY = "test-only-not-a-key"


def configure(app, handler, *, external=False, **kwargs):
    base = app.state.settings.model_dump()
    base.update(
        ai_mode="deepseek" if external else "intranet",
        ai_url="" if external else LOCAL,
        ai_model="mock",
        ai_key=SecretStr(KEY),
        ai_allow_external=external,
        **kwargs,
    )
    settings = Settings(**base)
    app.state.settings = settings
    app.state.planner = ChatPlanner(settings, transport=httpx.MockTransport(handler))


def plan(operation="listStations", args="{}"):
    call = dict(type="function", function={"name": operation, "arguments": args})
    return httpx.Response(
        200,
        json={
            "choices": [
                {
                    "finish_reason": "tool_calls",
                    "message": {"tool_calls": [call], "content": "无依据的模型回答不应展示"},
                }
            ]
        },
    )


@pytest.mark.parametrize(
    "options",
    [
        {"ai_mode": "deepseek", "ai_key": KEY},
        {"ai_mode": "deepseek", "ai_allow_external": True},
        {"ai_mode": "deepseek", "ai_url": LOCAL, "ai_key": KEY, "ai_allow_external": True},
        *[
            {"ai_mode": "intranet", "ai_url": url}
            for url in [
                "https://api.deepseek.com/chat/completions",
                "https://10.0.0.5/v1/chat/completions?url=bad",
                "http://192.168.0.5/chat/completions",
                "http://169.254.169.254/chat/completions",
                "https://127.0.0.1@example.com/chat/completions",
            ]
        ],
    ],
)
def test_only_explicit_trusted_destinations(options):
    with pytest.raises(ValidationError):
        Settings(**options, ai_model="test")


async def test_default_off_even_if_question_requests_provider(site):
    app, a = site
    assert app.state.planner is None
    assert (await checked(a.get(BASE + "/capabilities")))["assistant"]["mode"] == "client-rules"
    question = dict(question="有哪些机床联网", consent="deepseek")
    assert (await checked(a.post(ASK, json=question)))["mode"] == "rules"
    report = await checked(a.get(USAGE))
    assert report["mode"] == "off" and not report["attempts"]
    await checked(a.post(ASK, json={**question, "endpoint": "https://example.org"}), 422)
    async with app.state.database.sessions() as db:
        assert await db.scalar(select(AssistantRun)) is None


async def test_server_tool_selection_no_raw_data_and_sanitized_budget(site):
    app, a = site
    seen = []

    def handler(request):
        assert str(request.url) == DEEPSEEK and request.headers["authorization"] == f"Bearer {KEY}"
        seen.append(json.loads(request.content))
        return plan("orderDetail")

    configure(app, handler, external=True, ai_per_minute=1)
    sid = await write(a, "station.save", **STATION)
    pid = await write(a, "product.save", **PRODUCT)
    line = await order_line(a, pid, 80)
    for drawing, qty in [("B", 30), ("C", 50)]:
        version = await publish(a, pid, drawing, [dict(stationId=sid, name="精加工")])
        bid = await write(
            a, "batch.dispatch", versionId=version, quantity=qty, number="L-" + drawing, lineId=line
        )
        tid = next(t["id"] for t in (await workspace(a))["tasks"] if t["batchId"] == bid)
        await write(a, "task.act", id=tid, action="claim")
        await write(a, "task.report", id=tid, quantity=qty)
        for action in ("pass", "release"):
            await write(a, "batch.decide", id=bid, action=action, quantity=qty)
    order = (await workspace(a))["orders"][0]["id"]
    data = dict(question="甲厂保密文件 SO-1，C图能发51件吗？", orderId=order, consent="deepseek")
    await checked(a.post(ASK, json={**data, "consent": "intranet"}), 409)
    facts = await checked(a.post(ASK, json=data))
    assert (await checked(a.post(ASK, json=data)))["reason"] == "budget"
    assert len(seen) == 1
    report = await checked(a.get(USAGE))
    assert report["attempts"] == [{"mode": "deepseek", "status": "verified", "count": 1}]
    assert KEY not in str(report) and order not in str(report)
    public = json.dumps(seen, ensure_ascii=False)
    assert all(value not in public for value in (order, "甲厂", "SO-1", "C图", "51", "保密文件", KEY))
    assert seen[0]["messages"][-1]["content"] == "能发"
    assert "无依据" not in str(facts) and facts["mode"] == "deepseek"
    amounts = facts["facts"]["lines"][0]["batches"]
    assert {b["drawing"]: b["available"] for b in amounts} == {"B": 30, "C": 50}
    async with app.state.database.sessions() as db:
        run = await db.scalar(select(AssistantRun))
        assert run.status == "verified" and run.operation == "orderDetail" and "甲厂" not in str(vars(run))


async def test_intranet_invalid_tool_timeout_and_no_redirect(site):
    app, a = site
    attempts = []

    async def handler(request):
        assert str(request.url) == LOCAL
        attempts.append(request.url)
        match len(attempts):
            case 1:
                return plan("device.control")
            case 2:
                return plan("listOrders", '{"workshop_id":"other"}')
            case 3:
                return httpx.Response(302, headers={"location": DEEPSEEK})
            case 4:
                return httpx.Response(200, content=b"A" * 33000)
            case 5:
                await asyncio.sleep(1)
        return plan()

    configure(app, handler, ai_timeout=0.1)
    payload = dict(question="车间机床开着吗", consent="intranet")
    assert (await checked(a.post(ASK, json={**payload, "question": "急停机床"})))["reason"] == "local"
    for _ in range(5):
        assert (await checked(a.post(ASK, json=payload)))["reason"] == "unavailable"
    assert (await checked(a.post(ASK, json=payload)))["operation"] == "listStations"
    assert len(attempts) == 6
    report = await checked(a.get(USAGE))
    assert {r["status"]: r["count"] for r in report["attempts"]} == {"verified": 1, "unavailable": 5}


async def test_model_permission_rechecked_after_provider_call(site):
    app, a = site
    sid = await write(a, "station.save", **STATION)
    async with http(app) as worker:
        user = await person(app, a, worker, ["operator"], [sid])
        await checked(worker.get(USAGE), 403)

        async def revoke(request):
            names = [tool["function"]["name"] for tool in json.loads(request.content)["tools"]]
            assert set(names) == {"listTasks", "listStations"}
            await write(a, "person.status", id=user["id"], active=False)
            return plan()

        configure(app, revoke)
        data = dict(question="设备还有哪些在运行", consent="intranet")
        await checked(worker.post(ASK, json={**data, "orderId": "other"}), 403)
        await checked(worker.post(ASK, json=data), 401)
