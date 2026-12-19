"""A separately consented intranet call may join and prioritize evidence, never author its facts."""

import asyncio
import json
from time import monotonic

import httpx
from sqlalchemy import select

from .. import model_service
from ..conversations import recheck
from ..factory.fields import ensure
from ..factory.tables import AssistantRun, Workspace
from ..model_planner import ChatPlanner, reserve
from .evidence import INSPECT, READY

QUESTIONS = {
    "release": "放行还缺哪项确认，什么时候能完成？",
    "return": "退回件的复检和放行窗口是否已经排定？",
    "inspect": "当班检验工位还能承接多少件？",
    "first": "首件预计何时能确认，下道工位何时空出？",
    "ship": "包装、单据和出库窗口都确认了吗？",
    "correction": "冲销后还有多少实物在库，能赶上发运吗？",
    "blocked": "暂停原因是否已经核实，预计何时恢复？",
    "unplanned": "工艺和备料是否齐备，最早何时能下达？",
    "transit": "接收方何时核对实收，下道工序能否接上？",
}


def candidates(result):
    # No customer, free text, dates, keys, files, notes, questions or real IDs.
    options = []
    aliases = {}
    for i, a in enumerate(result["actions"][:18]):
        flags = ["核实"]
        if a["days"] < 0:
            flags.append("已逾期")
        if a["days"] == 0:
            flags.append("今日到期")
        if a["code"] in READY:
            flags.append("优先发运")
        if a["code"] in INSPECT:
            flags.append("检验协调")
        if a["code"] in {"technical", "blocked", "frozen", "discrepancy"}:
            flags.append("解除阻塞")
        if len(a["orders"]) > 1:
            flags.append("多单共用")
        options.append(
            {
                "id": i,
                "issue": a["label"],
                "qty": a["quantity"],
                "role": a["role"],
                "station": aliases.setdefault(a["station"], len(aliases) + 1) if a["station"] else None,
                "earliestDueInDays": a["days"],
                "orders": len(a["orders"]),
                "allowed": flags,
            }
        )
    return options


def tradeoffs(result):
    """Link each eligible statement to one actual trial row. User text stays local."""
    impacts = {d["id"]: d for d in result["effects"]}
    rows = result["alternative"] or result["baseline"]
    rows = sorted(
        (r for r in rows if not result["focus"] or r["id"] in impacts or r["id"] == result["focus"]),
        key=lambda r: (r["id"] != result["focus"], r["verdict"] != "late", r["due"], r["number"]),
    )
    options, references = [], []
    for r in rows[:18]:
        move = impacts.get(r["id"], {})
        focus = r["id"] == result["focus"]
        delta = move.get("minutes")
        flags = ["核实"]
        if focus and result["blocked"]:
            flags.append("方案受限")
        if r["gaps"]:
            flags.append("缺少依据")
        if delta is not None and delta > 0:
            flags.append("齐套推后")
        if delta is not None and delta < 0:
            flags.append("齐套提前")
        if r["verdict"] == "late":
            flags.append("存在越期")
        if r["available"]:
            flags.append("核对发运")
        if focus and result["partial"] and not result["blocked"]:
            flags.append("分批核实")
        options.append(
            dict(
                id=len(options),
                focus=focus,
                strategy=result["strategy"],
                outstanding=r["outstanding"],
                available=r["available"],
                before=move.get("was"),
                after=r["verdict"],
                readyDeltaMinutes=delta,
                marginMinutes=r["margin"],
                gaps=len(r["gaps"]),
                allowed=flags,
            )
        )
        references.append(
            dict(
                number=r["number"],
                role="计划员",
                station=None,
                code="impact",
                next="请计划和现场核对当前安排。",
                focus=focus,
                row=r,
                delta=delta,
            )
        )
    return options, references


def discuss(reference, why, result):
    """Only cite server-computed values in the explanation and coordination draft."""
    r = reference["row"]
    delta = reference["delta"]
    label = "还欠 " + str(r["outstanding"]) + " 件"
    follow = "请核对工序衔接和发运条件。"
    if why == "方案受限":
        label = result["blocked"][0]
        follow = "先核实限制条件，再比较调整方案。"
    elif why == "缺少依据":
        label = r["gaps"][0]
        follow = "请补充依据后重算。"
    elif why in {"齐套提前", "齐套推后"}:
        label = f"{why} {abs(delta)} 分钟"
        follow = "请复核是否影响其他订单的承诺交期。" if delta < 0 else "请确认原单能否承受这次调整。"
    elif why == "存在越期":
        label = "预计晚于要求交期"
        follow = "请先核实最晚干预时间和可协调的工序。"
    elif why == "核对发运":
        label = f"目前有 {r['available']} 件可交"
        follow = "请交付人员核对实物、单据和发运窗口。"
    elif why == "分批核实":
        label = f"拟先交 {result['partial']['quantity']} 件"
        follow = "请核对批次图版和客户接收安排。"
    return dict(number=r["number"], reason=why, evidence=label, question=follow)


def render_selection(choices, options, actions):
    if len(choices) != 1 or choices[0]["finish_reason"] != "tool_calls":
        raise ValueError("ambiguous response")
    calls = choices[0]["message"]["tool_calls"]
    if len(calls) != 1 or calls[0]["type"] != "function" or calls[0]["function"]["name"] != "briefing":
        raise ValueError("invalid response")
    args = json.loads(calls[0]["function"]["arguments"])
    if (
        set(args) != {"priorities"}
        or not isinstance(args["priorities"], list)
        or not 1 <= len(args["priorities"]) <= 3
    ):
        raise ValueError("invalid agenda")
    seen = set()
    advice = []
    for item in args["priorities"]:
        pos = item["id"]
        if (
            set(item) != {"id", "reason"}
            or type(pos) is not int
            or not 0 <= pos < len(options)
            or pos in seen
            or item["reason"] not in options[pos]["allowed"]
        ):
            raise ValueError("unverified citation")
        seen.add(pos)
        source = actions[pos]
        pairs = [
            i
            for i, a in enumerate(actions[: len(options)])
            if i != pos and a["station"] and a["station"] == source["station"] and a["role"] == source["role"]
        ]
        advice.append(
            {
                "index": pos,
                "reason": item["reason"],
                "related": pairs,
                "question": QUESTIONS.get(source["code"], source["next"]),
            }
        )
    return advice


async def analyze(request, actor, version, result, *, comparison=False):
    state = request.app.state
    ensure(not getattr(state, "training", False), "access_denied", 403)
    async with state.database.sessions() as db:
        cfg, current = await model_service.resolve(request, actor, db, with_secret=True)
        active = await model_service.slot(db, actor.workshop_id)
        ensure(
            current == version
            and active
            and active.id == current
            and cfg.ai_mode == "intranet"
            and active.options.get("analysis") is True,
            "model_changed",
        )
    if comparison:
        options, actions = tradeoffs(result)
    else:
        options, actions = candidates(result), result["actions"]
    if not options:
        return {"status": "empty"}
    params = {
        "type": "object",
        "additionalProperties": False,
        "required": ["priorities"],
        "properties": {
            "priorities": {
                "type": "array",
                "minItems": 1,
                "maxItems": 3,
                "items": {
                    "type": "object",
                    "required": ["id", "reason"],
                    "additionalProperties": False,
                    "properties": {
                        "id": {"type": "integer", "enum": list(range(len(options)))},
                        "reason": {
                            "type": "string",
                            "enum": sorted({s for a in options for s in a["allowed"]}),
                        },
                    },
                },
            }
        },
    }
    payload = {
        "model": cfg.ai_model,
        "stream": False,
        "max_tokens": 280,
        "messages": [
            {
                "role": "system",
                "content": (
                    "比较制造计划，优先核实限制、受损订单和越期风险，兼顾急单收益。"
                    "readyDeltaMinutes 为齐套推迟分钟数，负数表示提前。"
                    "marginMinutes 为齐套至截止余量，负数表示超时。"
                    "未知值不能推测。仅调用 briefing，按优先级选 1 到 3 项。"
                    "每项只返回 id 和该项 allowed 中的理由。"
                    if comparison
                    else "为离散制造例会选择最值得立即协调的最多三项。兼顾可立即发运、逾期和共用工位。"
                    "负天数为逾期。只调用 briefing，按优先级返回输入 id 及对应 allowed 中的理由。"
                ),
            },
            {"role": "user", "content": json.dumps(options, ensure_ascii=False)},
        ],
        "tools": [
            {
                "type": "function",
                "function": {"name": "briefing", "description": "生成带依据的例会议程", "parameters": params},
            }
        ],
    }
    rid = await reserve(request, actor, cfg, version)
    if not rid:
        return {"status": "budget"}
    started = monotonic()
    status = "unavailable"
    try:
        try:
            async with asyncio.timeout(cfg.ai_timeout):
                answer = await ChatPlanner(cfg, getattr(state, "model_transport", None)).complete(payload)
            advice = render_selection(answer, options, actions)
            if comparison:
                advice = [discuss(actions[a["index"]], a["reason"], result) for a in advice]
        except (
            httpx.HTTPError,
            TimeoutError,
            AttributeError,
            ValueError,
            KeyError,
            IndexError,
            TypeError,
            RecursionError,
        ):
            advice = None
        async with state.database.sessions() as db:
            await recheck(request, db, actor)
            ensure(
                model_service.revision(await model_service.slot(db, actor.workshop_id)) == version,
                "model_changed",
            )
            ensure(
                await db.scalar(select(Workspace.revision).where(Workspace.workshop_id == actor.workshop_id))
                == result["revision"],
                "revision_conflict",
            )
        if advice:
            status = "verified"
            return {"status": status, "priorities": advice}
        return {"status": status}
    finally:
        async with state.database.transaction() as db:
            event = await db.get(AssistantRun, rid)
            event.status = status
            event.operation = "planReview" if comparison else "productionBrief"
            event.elapsed_ms = round((monotonic() - started) * 1000)
