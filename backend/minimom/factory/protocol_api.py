"""Scope checked diagnostics, time-window reports and isolated, local simulation exercises."""

import asyncio
import sqlite3
from contextlib import closing
from typing import Annotated

from fastapi import APIRouter, Request
from pydantic import Field
from sqlalchemy import select, text

from ..config import API
from ..errors import Problem
from ..identity.api import Principal
from ..identity.service import current
from ..mdc.profiles import FIELDS, LABELS, PROTOCOLS, UNITS, starter
from ..mdc.runtime import Runtime, Scenario, millis
from .context import Job
from .fields import Id, Input, ensure
from .machine_stats import analyze
from .monitoring import visible_sample
from .observations import status, timestamp
from .tables import MachineChannel

router = APIRouter(prefix=API + "/workshops/{workshop_id}", tags=["devices"])


def bound_source(state, channel):
    source = state.mdc.get(channel.id)
    return source if source and source.matches(channel) else None


def local_status(state, source, can_test):
    try:
        with closing(Runtime(state.mdc_directory)) as runtime:
            data = {"health": runtime.summary(source.channel)}
            if source.simulated and can_test:
                data["trials"] = runtime.last(source.channel, 6)
            return data
    except sqlite3.Error:
        return {"health": {"connected": False}}


async def live_context(request, actor, channel):
    state = request.app.state
    source = bound_source(state, channel)
    if not source:
        return {}
    result = {"adapter": source.public()}
    if "devices.configure" in actor.grants:
        result.update(await asyncio.to_thread(local_status, state, source, "guard.review" in actor.grants))
    return result


async def binding(db, actor, station_id, channel_id):
    from .read import begin

    rev = await begin(db, actor.workshop_id)
    station = await Job(db, actor, rev).station(station_id)
    channel = await db.scalar(
        select(MachineChannel).where(
            MachineChannel.workshop_id == actor.workshop_id,
            MachineChannel.id == channel_id,
            MachineChannel.active_station == station.id,
            MachineChannel.area_id == station.area_id,
        )
    )
    ensure(channel, "channel_closed")
    return channel


@router.get("/device-statistics")
async def statistics(
    request: Request, actor: Principal, workshop_id: str, stationId: Id, channelId: Id, seconds: int
):
    actor.require("stations.read", workshop_id)
    ensure(
        len(request.query_params.multi_items()) == 3 and seconds in (900, 3600, 28800, 86400),
        "invalid_query",
        422,
    )
    state = request.app.state
    async with state.database.sessions() as db:
        channel = await binding(db, actor, stationId, channelId)
        at = millis()
        actor = actor.at_station(stationId)
        permissions = ("engineering.read" in actor.grants, "tasks.read" in actor.grants)
        key = (actor.workshop_id, channel.id, seconds, permissions)
        cached = state.machine_stats.get(key)
        if cached and 0 <= at - cached[0] < min(30000, seconds * 5):
            return cached[1]
        result = await analyze(db, channel, actor, seconds, at)
        if len(state.machine_stats) >= 128:
            state.machine_stats.pop(next(iter(state.machine_stats)))
        state.machine_stats[key] = (at, result)
        return result


@router.get("/device-diagnostics")
async def diagnostics(request: Request, actor: Principal, workshop_id: str, stationId: Id, channelId: Id):
    actor.require("stations.read", workshop_id)
    actor = actor.at_station(stationId)
    actor.require("devices.configure", workshop_id)
    ensure(len(request.query_params.multi_items()) == 2, "invalid_query", 422)
    state = request.app.state
    async with state.database.sessions() as db:
        channel = await binding(db, actor, stationId, channelId)
        source = bound_source(state, channel)
        at = millis()
        latest = visible_sample(actor, channel.last_sample) or {}
        quality = status(channel.last_sample, channel.stale_seconds, at)
        points = []
        for field in FIELDS:
            if field in ("program", "block") and "engineering.read" not in actor.grants:
                continue
            if source and field not in source.points:
                continue
            points.append(
                {
                    "key": field,
                    "name": LABELS[field],
                    "unit": UNITS.get(field, ""),
                    "point": source.points[field] if source else field,
                    "factor": source.scale.get(field, 1) if source else 1,
                    "value": latest.get(field) if quality["quality"] == "valid" else None,
                }
            )
        return {
            **await live_context(request, actor, channel),
            **quality,
            "points": points,
            "templates": {
                name: starter(channel, protocol, [row["key"] for row in points])
                for protocol, name in PROTOCOLS.items()
            }
            if not source or not source.simulated
            else {},
            "asOf": timestamp(at),
            "channelId": channel.id,
            "seq": latest.get("seq"),
        }


class Exercise(Input):
    nonce: Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{16,36}$")]
    stationId: Id
    channelId: Id
    scenario: Scenario


def enqueue(directory, channel, data, operator):
    try:
        with closing(Runtime(directory)) as runtime:
            health = runtime.summary(channel)
            if data.scenario != "production":
                ensure(
                    health.get("connected")
                    and not any(health.get(k) for k in ("disabled", "inputError", "outputError"))
                    and -2000 <= millis() - health.get("lastSource", 0) < 6000,
                    "simulator_offline",
                    503,
                )
            return runtime.schedule(channel, data.scenario, operator, data.nonce)
    except sqlite3.Error:
        raise Problem(503, "simulator_offline") from None
    except ValueError as error:
        raise Problem(409, str(error)) from None


@router.post("/device-simulation")
async def exercise(request: Request, actor: Principal, workshop_id: str, data: Exercise):
    for right in ("stations.read", "devices.configure", "guard.review"):
        actor.at_station(data.stationId).require(right, workshop_id)
    ensure(request.headers.get("X-MiniMOM-Scope"), "scope_required", 428)
    ensure(not request.query_params, "invalid_query", 422)
    state = request.app.state
    ensure(state.settings.environment == "local" and state.mdc_directory is not None, "simulation_only", 403)
    async with state.database.transaction() as db:
        if db.get_bind().dialect.name == "sqlite":
            await db.execute(text("BEGIN IMMEDIATE"))
        actor_station = await Job(db, actor, 0).station(data.stationId)
        channel = await db.scalar(
            select(MachineChannel)
            .where(
                MachineChannel.workshop_id == workshop_id,
                MachineChannel.id == data.channelId,
                MachineChannel.active_station == actor_station.id,
                MachineChannel.area_id == actor_station.area_id,
            )
            .with_for_update()
        )
        ensure(channel, "channel_closed")
        ensure(
            await current(db, request.cookies.get(state.settings.cookie, "")) == actor, "scope_changed", 403
        )
        source = bound_source(state, channel)
        ensure(source and source.simulated, "simulation_only", 403)
        ensure(data.scenario != "reference" or source.name == "SIM-03", "lathe_only", 422)
        token = await asyncio.to_thread(enqueue, state.mdc_directory, channel.id, data, actor.person_id)
    return {"id": token, "scenario": data.scenario}
