"""Independent protocol inputs and durable, authenticated HTTP outputs."""

import asyncio
import json
import logging
import sqlite3
from contextlib import aclosing, closing, contextmanager
from urllib.parse import urlsplit

import httpx

from ..errors import Problem
from ..gateway import publish, settings
from .guard import LabObserver
from .outbox import Outbox
from .profiles import FIELDS, LABELS, UNITS, normalize
from .runtime import Runtime, millis

LOG = logging.getLogger(__name__)


def reader(site):
    if urlsplit(site.endpoint).hostname.endswith(".invalid"):
        raise ValueError("unconfigured protocol template")
    if site.protocol == "mtconnect":
        from .mt_reader import stream
    else:
        from .ua_reader import stream
    return stream


def evidence(site, at, values, row):
    """Keep engineering text and credentials out of the portable point sheet."""
    points = []
    for k in FIELDS:
        if k not in site.points:
            continue
        point = {
            "key": k,
            "name": LABELS[k],
            "point": site.points[k],
            "unit": UNITS.get(k, ""),
            "factor": site.scale.get(k, 1),
            "observed": k in row,
        }
        if k in (*UNITS, "counter") and k in row:
            point.update(raw=float(values[k]), value=row[k])
        elif k in ("state", "mode"):
            point["value"] = row.get(k)
        points.append(point)
    return {"at": at, "points": points}


async def test_input(site, records=None):
    """Validate the input mapping independently. No MOM token, outbox or lab action needed."""
    previous = baseline = None
    try:
        async with (
            asyncio.timeout(max(12, site.period * 2 + 6)),
            aclosing(reader(site)(site)) as samples,
        ):
            async for at, values in samples:
                if not -2000 <= millis() - at < max(5000, site.period * 3000):
                    continue
                row = normalize(site, values)
                if row["state"] in ("unknown", "offline"):
                    previous = None
                    continue
                if previous is not None and at > previous:
                    if records is not None:
                        records.extend([baseline, evidence(site, at, values, row)])
                    return True, f"{at - previous} ms · " + ", ".join(sorted(row))
                previous = at
                if records is not None:
                    baseline = evidence(site, at, values, row)
    except Exception as exc:
        # Do not put authentication information or server responses in the console.
        return False, type(exc).__name__
    return False, "没有连续有效采样"


class Collector:
    def __init__(self, site, store, runtime, destination):
        self.site = site
        self.mapping = site.mapping
        self.channel = site.channel
        self.store = store
        self.runtime = runtime
        self.destination = destination
        self.changed = asyncio.Event()
        self.state = {
            "period": site.period,
            "started": millis(),
            "reconnects": 0,
            "read": 0,
            "mapping": self.mapping,
        }
        self.guard = LabObserver(runtime, site)
        self.disabled = False

    def append(self, at, values):
        if not millis() - 86_400_000 <= at <= millis() + 2000:
            raise ValueError("source clock")
        previous = self.store.stats(self.channel)
        if at <= previous.get("at", 0):
            return
        row = normalize(self.site, values)
        if self.site.simulated:
            self.guard.evaluate(row, values, at)
        self.store.append(self.channel, at, {**row, "mapping": self.mapping})
        self.state.update(
            read=self.state["read"] + 1,
            lastSource=at,
            lagMs=max(0, millis() - at),
            inputError=None,
            sourceState=row["state"],
        )
        self.changed.set()

    async def receive(self, read):
        retry = 1
        while not self.disabled:
            try:
                async with aclosing(read(self.site)) as samples:
                    async for at, values in samples:
                        if self.disabled:
                            return
                        self.append(at, values)
                        retry = 1
                raise ConnectionError("source closed")
            except Exception as exc:
                kind = type(exc).__name__
                self.state["reconnects"] += 1
                if not self.state.get("inputError"):
                    LOG.warning("%s: input interrupted (%s)", self.site.name, kind)
                    self.store.append(self.channel, millis(), {"state": "offline", "mapping": self.mapping})
                    self.changed.set()
                self.state.update(inputError=kind, sourceState="offline")
                await asyncio.sleep(retry)
                retry = min(retry * 2, 15)

    async def send(self, client):
        retry = 1
        limit = 100
        while not self.disabled:
            self.changed.clear()
            self.store.expire(self.channel, millis())
            batch = self.store.batch(self.channel, limit)
            if not batch:
                await self.changed.wait()
                continue
            try:
                receipt = await asyncio.to_thread(publish, client, self.destination, batch)
            except (Problem, httpx.HTTPError, OSError, ValueError) as exc:
                status = exc.status if isinstance(exc, Problem) else 0
                self.state["outputError"] = str(status) if status else "network"
                if status in (401, 403):
                    # A revoked device must never be reassigned or silently re-enrolled.
                    self.disabled = True
                    LOG.warning("%s: channel authorization denied", self.site.name)
                    return
                if status in (409, 413, 422):
                    if len(batch) > 1:
                        limit = 1
                    else:
                        self.store.quarantine(self.channel, batch[0]["seq"], str(status))
                    continue
                await asyncio.sleep(retry)
                retry = min(retry * 2, 15)
            else:
                self.store.confirm(self.channel, batch, receipt, millis())
                self.state["outputError"] = None
                retry = 1
                limit = 100
                await asyncio.sleep(0)

    async def heartbeat(self):
        while True:
            stats = self.store.stats(self.channel)
            self.runtime.health(self.channel, {**self.state, **stats, "disabled": self.disabled})
            if self.disabled:
                return
            await asyncio.sleep(1)

    async def run(self, stream):
        with httpx.Client(timeout=5, trust_env=False, follow_redirects=False) as client:
            async with asyncio.TaskGroup() as group:
                rx = group.create_task(self.receive(stream))
                group.create_task(self.heartbeat())
                await self.send(client)
                rx.cancel()


@contextmanager
def exclusive_collector(directory):
    # A process-scoped lock on a separate file. A crash releases the lock without
    # holding up the outbox or the diagnostic reader.
    with closing(sqlite3.connect(directory / "collector.lock", timeout=0)) as lock:
        try:
            lock.execute("BEGIN IMMEDIATE")
        except sqlite3.OperationalError:
            raise Problem(409, "collector_already_running") from None
        yield


async def run(sources, directory, origin):
    secrets = json.loads((directory / "credentials.json").read_text())
    if not isinstance(secrets, dict):
        raise ValueError("Expected per-channel credentials")
    with (
        exclusive_collector(directory),
        closing(Outbox(directory)) as store,
        closing(Runtime(directory)) as runtime,
    ):
        ready = []
        for channel, site in sources.items():
            try:
                token = secrets.get(channel)
                stream = reader(site)
                destination = settings(
                    {
                        "MINIMOM_GATEWAY_ORIGIN": origin,
                        "MINIMOM_GATEWAY_CHANNEL": channel,
                        "MINIMOM_GATEWAY_KEY": token if isinstance(token, str) else "",
                    }
                )
            except (ImportError, ValueError, Problem):
                LOG.error("%s: check protocol module, endpoint and channel configuration", site.name)
                runtime.health(channel, {"disabled": True, "inputError": "configuration"})
                continue
            ready.append((Collector(site, store, runtime, destination), stream))
        if not ready:
            raise ValueError("No usable channels")
        async with asyncio.TaskGroup() as group:
            for job, stream in ready:
                group.create_task(job.run(stream))
