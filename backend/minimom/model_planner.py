"""Optional single-turn planner. Only a fixed vocabulary crosses the model boundary."""

import asyncio
import json
import re
from datetime import UTC, datetime
from time import monotonic
from typing import Annotated, Literal

import httpx
from fastapi import APIRouter, Request
from pydantic import Field, ValidationError
from sqlalchemy import func, select

from . import model_service
from .assistant import TOOLS, Proposal, ReadRun, Tool
from .config import API, Settings
from .conversations import CREDENTIAL, locked
from .errors import Problem
from .factory.fields import Id, Input, ensure
from .factory.tables import AssistantRun
from .identity.api import Principal
from .identity.service import current
from .identity.tables import now
from .modules import READS

router = APIRouter(prefix=API + "/workshops/{workshop_id}/assistant", tags=["assistant"])
DEEPSEEK = "https://api.deepseek.com/chat/completions"
DESCRIPTIONS = {
    "listOrders": "浏览已授权的订单列表、状态和交期",
    "orderDetail": "核对已选订单的明细、批次进度、分图版可交数量",
    "listStations": "查看机床或工位的采集时间、运行状态与信号质量",
    "listTasks": "浏览已授权的生产任务、工序与报工进展",
}
# Match locally. Never interpolate user text, object identifiers or business records into a prompt.
TERMS = re.compile(
    r"机床|设备|工位|开机|停机|待机|空闲|在转|开着|开工|运行|机器|报警|告警|采集|断线|联网|"
    r"排队|订单|交付|交期|交货|到期|这单|单子|交差|在制|手头|客户|"
    r"批次|可交|可发|能发|发货|能交|出货|发走|够不够|图版|版次|还差|欠交|"
    r"工序|任务|干活|干到|现场|生产|报工|进度|进展|多少|状态|还有|有没有|哪些|情况|如何|剩余"
)
UNSUPPORTED = re.compile(
    r"急停|复位|执行|控制|帮我停|下发|签收|修改|删除|审批|批准|放行操作|上传|下载|"
    r"密码|密钥|凭证|脚本|指令|新建|登记|预填|草稿|换版|交接|领用|备料|齐套|模型|待判定"
)


class Question(Input):
    question: Annotated[str, Field(min_length=1, max_length=360)]
    orderId: Id | None = None
    consent: Literal["intranet", "deepseek"]
    revision: Id | None = None


def capability(settings, actor):
    if settings.ai_mode == "off" or not any(READS[t].grant in actor.grants for t in TOOLS):
        return {"mode": "client-rules", "modelConnected": False}
    return {"mode": settings.ai_mode, "modelConnected": False, "optIn": True, "disclosure": "intent-only"}


def intent(question):
    if UNSUPPORTED.search(question) or CREDENTIAL.search(question):
        return ""
    return " ".join(dict.fromkeys(TERMS.findall(question)))[:160]


class ProviderStatus(ValueError):
    """Provider body and request metadata are deliberately excluded."""

    def __init__(self, status):
        super().__init__("Unexpected provider status")
        self.status = status


class ChatPlanner:
    def __init__(self, settings: Settings, transport=None):
        self.settings = settings
        self.transport = transport

    async def propose(self, question: str, *, allowed: tuple[Tool, ...], order_id: str | None) -> dict:
        words = intent(question)
        if not words or not allowed or self.settings.ai_mode == "off":
            raise ValueError("No permitted intent")
        tools = [
            {
                "type": "function",
                "function": {
                    "name": name,
                    "description": DESCRIPTIONS[name],
                    "parameters": {"type": "object", "properties": {}, "additionalProperties": False},
                },
            }
            for name in allowed
        ]
        payload = {
            "model": self.settings.ai_model,
            "messages": [
                {
                    "role": "system",
                    "content": "仅按意图选一个无参只读工具。不确定时不调用，不回答问题。",
                },
                {"role": "user", "content": words},
            ],
            "tools": tools,
            "stream": False,
            "max_tokens": 128,
        }
        choices = await self.complete(payload)
        # Ignore generated prose. A proposal cannot select an order or supply any parameters.
        if (
            not isinstance(choices, list)
            or len(choices) != 1
            or choices[0].get("finish_reason") != "tool_calls"
        ):
            raise ValueError("No unique choice")
        calls = choices[0]["message"]["tool_calls"]
        if not isinstance(calls, list) or len(calls) != 1 or calls[0]["type"] != "function":
            raise ValueError("No unique function")
        call = calls[0]["function"]
        if call["name"] not in allowed or json.loads(call["arguments"]) != {}:
            raise ValueError("Invalid proposal")
        step = Proposal(operation=call["name"], order_id=order_id if call["name"] == "orderDetail" else None)
        return step.model_dump(exclude_none=True)

    async def complete(self, payload):
        key = self.settings.ai_key.get_secret_value()
        headers = {"Accept-Encoding": "identity"}
        if key:
            headers["Authorization"] = f"Bearer {key}"
        url = self.settings.ai_url
        if self.settings.ai_mode == "deepseek":
            url = DEEPSEEK
            payload["thinking"] = {"type": "disabled"}
        async with httpx.AsyncClient(
            transport=self.transport,
            follow_redirects=False,
            trust_env=False,
            timeout=self.settings.ai_timeout,
        ) as client:
            async with client.stream("POST", url, headers=headers, json=payload) as response:
                if response.status_code != 200:
                    raise ProviderStatus(response.status_code)
                if response.headers.get("content-encoding", "identity") != "identity":
                    raise ValueError("Unsupported model response")
                body = bytearray()
                async for chunk in response.aiter_bytes():
                    if len(body) + len(chunk) > 32768:
                        raise ValueError("Model response too large")
                    body.extend(chunk)
        return json.loads(body)["choices"]


def create(settings):
    return ChatPlanner(settings) if settings.ai_mode != "off" else None


def budget_start(instant):
    return int(datetime.fromtimestamp(instant, UTC).replace(hour=0, minute=0, second=0).timestamp())


@router.get("/usage")
async def usage(request: Request, actor: Principal, workshop_id: str):
    """Daily factory totals only, including failed or interrupted attempts. No individual prompts."""
    actor.require("audit.read", workshop_id)
    ensure(actor.stations is None and not actor.area_id, "access_denied", 403)
    ensure(not request.query_params, "invalid_query", 422)
    instant = now()
    async with request.app.state.database.sessions() as db:
        cfg, _ = await model_service.resolve(request, actor, db)
        latency = await db.scalar(
            select(func.avg(AssistantRun.elapsed_ms)).where(
                AssistantRun.workshop_id == workshop_id, AssistantRun.started_at >= budget_start(instant)
            )
        )
        rows = await db.execute(
            select(AssistantRun.mode, AssistantRun.status, func.count())
            .where(AssistantRun.workshop_id == workshop_id, AssistantRun.started_at >= budget_start(instant))
            .group_by(AssistantRun.mode, AssistantRun.status)
        )
        attempts = [{"mode": mode, "status": state, "count": count} for mode, state, count in rows]
    return {
        "day": datetime.fromtimestamp(instant, UTC).date().isoformat(),
        "mode": cfg.ai_mode,
        "daily": cfg.ai_daily,
        "perMinute": cfg.ai_per_minute,
        "attempts": attempts,
        "averageMs": round(latency) if latency is not None else None,
    }


async def reserve(request, actor, cfg, version):
    """Shared budgets across processes. Release the DB transaction before model I/O."""
    async with locked(request, actor) as db:
        ensure(
            model_service.revision(await model_service.slot(db, actor.workshop_id)) == version,
            "model_changed",
        )
        instant = now()
        midnight = budget_start(instant)
        query = (
            select(func.count())
            .select_from(AssistantRun)
            .where(AssistantRun.workshop_id == actor.workshop_id)
        )
        day = await db.scalar(query.where(AssistantRun.started_at >= midnight))
        minute = await db.scalar(
            query.where(AssistantRun.actor_id == actor.person_id, AssistantRun.started_at > instant - 60)
        )
        if day >= cfg.ai_daily or minute >= cfg.ai_per_minute:
            return None
        row = AssistantRun(
            workshop_id=actor.workshop_id,
            actor_id=actor.person_id,
            area_id=actor.area_id,
            request_id=request.state.request_id,
            mode=cfg.ai_mode,
            status="pending",
            started_at=instant,
        )
        db.add(row)
        await db.flush()
        return row.id


@router.post("/ask")
async def ask(request: Request, actor: Principal, workshop_id: str, data: Question):
    svc = request.app.state
    ensure(actor.workshop_id == workshop_id and actor.grants, "access_denied", 403)
    ensure(not request.query_params, "invalid_query", 422)
    ensure(request.headers.get("X-MiniMOM-Scope"), "scope_required", 428)
    fallback = {"mode": "rules", "reason": "local"}
    if not intent(data.question):
        return fallback
    async with svc.database.sessions() as db:
        cfg, version = await model_service.resolve(request, actor, db, with_secret=True)
    if cfg.ai_mode == "off":
        return fallback
    ensure(data.consent == cfg.ai_mode, "model_consent", 409)
    ensure((data.revision or "environment") == version, "model_changed")
    planner = (
        svc.planner if version == "environment" else ChatPlanner(cfg, getattr(svc, "model_transport", None))
    )
    if not planner:
        return fallback

    async def resolve():
        async with svc.database.sessions() as db:
            return await current(db, request.cookies.get(cfg.cookie, ""))

    run = ReadRun(svc.gateway, actor, resolve)
    allowed = tuple(t for t in run.allowed if t != "orderDetail" or data.orderId)
    ensure(allowed and (not data.orderId or "orderDetail" in allowed), "access_denied", 403)
    started = monotonic()
    rid = await reserve(request, actor, cfg, version)
    if not rid:
        return {**fallback, "reason": "budget"}
    operation = None
    outcome = "rejected"
    try:
        ensure(await resolve() == actor, "scope_changed", 403)
        try:
            async with asyncio.timeout(cfg.ai_timeout):
                proposed = await planner.propose(data.question, allowed=allowed, order_id=data.orderId)
            step = Proposal.model_validate(proposed)
            if step.operation not in allowed or (step.order_id and step.order_id != data.orderId):
                raise ValueError("Invalid intent")
        except (
            httpx.HTTPError,
            TimeoutError,
            ValidationError,
            AttributeError,
            ValueError,
            KeyError,
            IndexError,
            TypeError,
            RecursionError,
        ):
            ensure(await resolve() == actor, "scope_changed", 403)
            outcome = "unavailable"
            return {**fallback, "reason": outcome}
        operation = step.operation
        try:
            facts = await run.read(proposed)
        except (TimeoutError, Problem) as problem:
            if isinstance(problem, Problem) and problem.code != "read_budget_exhausted":
                raise
            ensure(await resolve() == actor, "scope_changed", 403)
            outcome = "unavailable"
            return {**fallback, "reason": outcome}
        outcome = "verified"
        return {"mode": cfg.ai_mode, "operation": operation, "facts": facts}
    finally:
        async with svc.database.transaction() as db:
            row = await db.get(AssistantRun, rid)
            row.operation = operation
            row.status = outcome
            row.elapsed_ms = round((monotonic() - started) * 1000)
