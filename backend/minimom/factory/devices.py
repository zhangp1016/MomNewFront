"""Machine -> MOM telemetry only. Never queue a command to the sending principal."""

import hashlib
import re
import secrets
from time import time
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Request, Security
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import Field, PrivateAttr
from sqlalchemy import delete, func, select, text

from ..config import API
from ..identity.api import Principal
from ..identity.tables import Workshop, now
from .context import Action, Job, iso
from .fields import Id, Name, ensure
from .monitoring import incidents, installed, monitor_sample, visible_sample
from .observations import GatewayBatch, Replay, ordered, status, time_ms, timestamp
from .tables import Area, Asset, MachineChannel, MachineSample, MonitorCase, Station

router = APIRouter(prefix=API, tags=["devices"])
bearer = HTTPBearer(scheme_name="observationKey", auto_error=False)
DAY = 86400


class OpenChannel(Action):
    right = "devices.configure"
    kind: Literal["device.open"]
    assetId: Id
    stationId: Id
    source: Name
    serial: Name
    controller: Name
    staleSeconds: Annotated[int, Field(ge=3, le=900)] = 15
    _key: str = PrivateAttr(default="")

    async def execute(self, job: Job):
        station = await job.station(self.stationId)
        machine = await installed(job.db, station)
        ensure(
            station.kind not in ("qc", "manual") and machine and machine.id == self.assetId,
            "machine_required",
        )
        exists = await job.db.scalar(
            select(MachineChannel.id).where(
                MachineChannel.workshop_id == job.shop, MachineChannel.active_station == station.id
            )
        )
        ensure(not exists, "channel_exists")
        self._key = secrets.token_hex(32)
        channel = await job.put(
            MachineChannel(
                workshop_id=job.shop,
                station_id=station.id,
                area_id=station.area_id,
                asset_id=machine.id,
                source=self.source,
                serial=self.serial,
                controller=self.controller,
                stale_seconds=self.staleSeconds,
                active_station=station.id,
                token_hash=hashlib.sha256(self._key.encode()).hexdigest(),
            )
        )
        return channel.id, f"{station.code} · {machine.code} · 开通只读采集 · {self.source}"


def revoke(channel):
    channel.active_station = None
    channel.token_hash = None
    channel.revoked_at = now()


async def disconnect(job, asset_id):
    active = await job.db.scalar(
        select(MachineChannel)
        .where(
            MachineChannel.workshop_id == job.shop,
            MachineChannel.asset_id == asset_id,
            MachineChannel.active_station.is_not(None),
        )
        .with_for_update()
    )
    if active:
        revoke(active)
    return bool(active)


class CloseChannel(Action):
    right = "devices.configure"
    kind: Literal["device.close"]
    id: Id

    async def execute(self, job: Job):
        channel = await job.db.scalar(
            select(MachineChannel)
            .where(MachineChannel.workshop_id == job.shop, MachineChannel.id == self.id)
            .with_for_update()
        )
        ensure(channel and channel.active_station, "channel_closed")
        station = await job.station(channel.station_id, active=False)
        revoke(channel)
        return channel.id, f"{station.code} · 撤销只读采集 · {channel.source}"


@router.post("/device-observations")
async def ingest(
    request: Request,
    data: GatewayBatch,
    auth: Annotated[HTTPAuthorizationCredentials | None, Security(bearer)],
):
    ensure(not request.query_params and "cookie" not in request.headers, "gateway_only", 403)
    ensure(
        auth
        and len(request.headers.getlist("authorization")) == 1
        and re.fullmatch(r"[a-f0-9]{64}", auth.credentials),
        "channel_denied",
        401,
    )
    digest = hashlib.sha256(auth.credentials.encode()).hexdigest()
    async with request.app.state.telemetry_writer, request.app.state.database.transaction() as db:
        if db.get_bind().dialect.name == "sqlite":
            await db.execute(text("BEGIN IMMEDIATE"))
        channel = await db.scalar(
            select(MachineChannel)
            .where(
                MachineChannel.id == data.channelId,
                MachineChannel.token_hash == digest,
                MachineChannel.active_station == MachineChannel.station_id,
            )
            .with_for_update()
        )
        ensure(channel, "channel_denied", 401)
        bound = await db.scalar(
            select(Station.id)
            .join(Area, Area.id == Station.area_id)
            .join(Workshop, Workshop.id == Station.workshop_id)
            .join(Asset, Asset.station_id == Station.id)
            .where(
                Station.id == channel.station_id,
                Station.area_id == channel.area_id,
                Station.workshop_id == channel.workshop_id,
                Station.active,
                Asset.id == channel.asset_id,
                Asset.active,
                Asset.area_id == Station.area_id,
                Asset.workshop_id == channel.workshop_id,
                Area.active,
                Workshop.active,
            )
        )
        ensure(bound, "channel_denied", 401)
        samples = ordered(data.samples)
        environment = request.app.state.settings.environment
        mapping = (channel.last_sample or {}).get("mapping") or ""
        if environment == "lan_trial" and (request.state.trial_simulator or mapping.startswith("sim-")):
            # Only resume an existing simulated binding, with its exact commissioned point map.
            # A trial key cannot submit field data or be used through the public browser port.
            ensure(
                request.state.trial_simulator
                and channel.source.startswith("模拟采集")
                and mapping.startswith("sim-")
                and all(row.get("mapping") == mapping for row in samples),
                "simulation_only",
                403,
            )
        elif environment != "local":
            ensure(
                not any(row.get("mapping", "").startswith("sim-") for row in samples),
                "simulation_only",
                403,
            )
        received = int(time() * 1000)
        stored = {
            r.seq: r.sample
            for r in await db.scalars(
                select(MachineSample).where(
                    MachineSample.channel_id == channel.id, MachineSample.seq.in_([s["seq"] for s in samples])
                )
            )
        }
        accepted = late = 0
        for sample in samples:
            seq = sample["seq"]
            if seq in stored:
                ensure(stored[seq] == sample, "sample_conflict")
                continue
            captured = time_ms(sample["capturedAt"])
            ensure(received - DAY * 1000 <= captured <= received + 2000, "sample_clock", 422)
            prior = channel.last_sample
            # Time is authoritative. A delayed packet never rewinds the machine or its freshness.
            if not prior or (sample["capturedAt"], seq) > (prior["capturedAt"], prior["seq"]):
                channel.last_sample = sample
            else:
                late += 1
            db.add(
                MachineSample(
                    channel_id=channel.id, seq=seq, captured_ms=captured, received_ms=received, sample=sample
                )
            )
            await monitor_sample(db, channel, sample, received)
            accepted += 1
        if channel.pruned_at < now() - 3600:
            await db.execute(
                delete(MachineSample).where(
                    MachineSample.channel_id == channel.id,
                    MachineSample.captured_ms < received - 7 * DAY * 1000,
                )
            )
            channel.pruned_at = now()
        return {
            "accepted": accepted,
            "duplicates": len(data.samples) - accepted,
            "late": late,
            "receivedAt": timestamp(received),
        }


@router.post("/workshops/{workshop_id}/device-replay")
async def replay(request: Request, actor: Principal, workshop_id: str, data: Replay):
    actor.require("stations.read", workshop_id)
    ensure(not request.query_params, "invalid_query", 422)
    # This path has no channel, no mutation context, and no reference to production state.
    return data.timeline()


async def channels(db, actor, stations, *, stable=False):
    if not stations:
        return {}
    query = select(MachineChannel).where(
        MachineChannel.workshop_id == actor.workshop_id, MachineChannel.active_station.in_(stations)
    )
    # Use the same head, history and event watermark in a device response, even on READ COMMITTED.
    rows = await db.scalars(query.with_for_update(read=True) if stable else query)
    return {row.station_id: row for row in rows}


def overview(channel, at_ms):
    if not channel:
        return {}
    return status(channel.last_sample, channel.stale_seconds, at_ms)


def channel_info(channel, actor):
    item = {
        "id": channel.id,
        "stationId": channel.station_id,
        "assetId": channel.asset_id,
        "source": channel.source,
        "staleSeconds": channel.stale_seconds,
    }
    if "resources.read" in actor.grants:
        item.update(serial=channel.serial, controller=channel.controller, createdAt=iso(channel.created_at))
    return item


async def outstanding(db, actor, stations):
    if not stations or "tasks.read" not in actor.grants:
        return {}
    stations = [s for s in stations if actor.permits(s, "tasks.read")]
    return dict(
        (
            await db.execute(
                select(MonitorCase.station_id, func.count())
                .where(
                    MonitorCase.workshop_id == actor.workshop_id,
                    MonitorCase.station_id.in_(stations),
                    MonitorCase.state != "closed",
                )
                .group_by(MonitorCase.station_id)
            )
        ).all()
    )


@router.get("/workshops/{workshop_id}/devices")
async def readings(
    request: Request,
    actor: Principal,
    workshop_id: str,
    stationId: Id | None = None,
    window: int | None = None,
    board: Literal["1"] | None = None,
    fleet: Literal["1"] | None = None,
):
    from .maintenance import service_log
    from .programs import issues
    from .read import begin

    actor.require("stations.read", workshop_id)
    ensure(
        set(request.query_params) <= {"stationId", "window", "board", "fleet"}
        and len(request.query_params.getlist("fleet")) <= 1
        and (not fleet or stationId)
        and len(request.query_params.getlist("board")) <= 1
        and not (stationId and board)
        and len(request.query_params.getlist("stationId")) <= 1
        and len(request.query_params.getlist("window")) <= 1
        and (window is None or (stationId and window in (30, 60, 120, 180, 360))),
        "invalid_query",
        422,
    )
    async with request.app.state.database.sessions() as db:
        rev = await begin(db, workshop_id)
        ids = []
        if stationId:
            station = await Job(db, actor, rev).station(stationId, active=False)
            ids = [station.id]
        if not stationId or fleet:
            ids += [
                sid
                for sid in await db.scalars(
                    select(Station.id).where(
                        Station.workshop_id == workshop_id,
                        Station.active,
                        Station.kind.not_in(("qc", "manual")),
                    )
                )
                if sid != stationId and actor.can_view_station(sid)
            ]
        active = await channels(db, actor, ids, stable=bool(stationId))
        pending = await outstanding(db, actor, ids)
        at = int(time() * 1000)
        result = {
            "revision": rev,
            "asOf": timestamp(at),
            "stations": [
                {"id": sid, **overview(active.get(sid), at), "openCases": pending.get(sid, 0)} for sid in ids
            ],
        }
        if stationId:
            actor = actor.at_station(stationId)
            channel = active.get(stationId)
            history = []
            if channel:
                # A window is measured in seconds. Include the full range even at
                # the fastest supported 250 ms interval, bounded for other gateways.
                since = at - 7 * DAY * 1000
                limit = 120
                if window and channel.last_sample:
                    latest = time_ms(channel.last_sample["capturedAt"])
                    since = max(since, latest - (window + 1) * 1000)
                    limit = 4 * (window + 1) + 1
                last = await db.scalars(
                    select(MachineSample)
                    .where(
                        MachineSample.channel_id == channel.id,
                        MachineSample.captured_ms >= since,
                    )
                    .order_by(MachineSample.captured_ms.desc(), MachineSample.seq.desc())
                    .limit(limit)
                )
                history = [visible_sample(actor, m.sample) for m in last][::-1]
            result.update(channel=channel_info(channel, actor) if channel else None, samples=history)
            if channel:
                from .protocol_api import live_context

                result.update(await live_context(request, actor, channel))
            if "tasks.read" in actor.grants:
                result["incidents"] = await incidents(db, actor, stationId, channel, at)
                result["issues"] = await issues(Job(db, actor, rev), stationId)
                if "resources.read" in actor.grants and station.kind not in ("qc", "manual"):
                    result["service"] = await service_log(db, actor, station)
        elif active:
            for summary in result["stations"]:
                current = active.get(summary["id"])
                if current and summary.get("quality") == "valid":
                    keys = ("rpm", "loadPct", "feedMmMin", "powerKw", "mode")
                    if board:
                        keys += ("counter", "tool", "alarm")
                        if actor.permits(summary["id"], "engineering.read"):
                            keys += ("program", "block")
                    summary["readings"] = {k: current.last_sample.get(k) for k in keys}
            if board:
                from .machine_stats import recent_load

                result["trends"] = await recent_load(db, active, at)
        return result


@router.get("/workshops/{workshop_id}/device-history")
async def history(
    request: Request,
    actor: Principal,
    workshop_id: str,
    stationId: Id,
    channelId: Id,
    anchor: Annotated[int, Query(ge=0, le=4102444800000)],
):
    """At most one minute on each side of the selected instant, within the current binding."""
    from .read import begin

    actor.require("stations.read", workshop_id)
    ensure(len(request.query_params.multi_items()) == 3, "invalid_query", 422)
    async with request.app.state.database.sessions() as db:
        revision = await begin(db, workshop_id)
        station = await Job(db, actor, revision).station(stationId)
        actor = actor.at_station(stationId)
        active = await channels(db, actor, [station.id], stable=True)
        channel = active.get(station.id)
        ensure(channel and channel.id == channelId, "channel_closed")
        at = int(time() * 1000)
        cutoff = at - 7 * DAY * 1000
        ensure(cutoff <= anchor <= at + 2000, "outside_history", 422)
        query = select(MachineSample).where(
            MachineSample.channel_id == channel.id,
            MachineSample.captured_ms.between(max(cutoff, anchor - 60000), anchor + 60000),
        )
        # Query from the middle outwards so that a burst of observations before an event
        # cannot displace the event itself or all samples following it.
        left = list(
            await db.scalars(
                query.where(MachineSample.captured_ms < anchor)
                .order_by(MachineSample.captured_ms.desc(), MachineSample.seq.desc())
                .limit(301)
            )
        )
        right = list(
            await db.scalars(
                query.where(MachineSample.captured_ms >= anchor)
                .order_by(MachineSample.captured_ms, MachineSample.seq)
                .limit(301)
            )
        )
        return {
            "mode": "history",
            "asOf": timestamp(at),
            "anchor": timestamp(anchor),
            "limited": len(left) > 300 or len(right) > 300,
            "samples": [visible_sample(actor, m.sample) for m in left[:300][::-1] + right[:300]],
            "staleSeconds": channel.stale_seconds,
        }
