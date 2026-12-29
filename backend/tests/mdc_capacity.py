"""Opt-in 60 s test with 30 OPC UA subscriptions. Run pytest -s tests/mdc_capacity.py."""

import asyncio
import json
import socket
import sqlite3
from contextlib import closing
from statistics import median, quantiles
from time import monotonic
from uuid import uuid4

import pytest
import uvicorn
from pydantic import SecretStr
from test_factory import SHOP, checked, http, setup, workspace

from minimom.app import create_app
from minimom.config import Settings
from minimom.mdc.collector import run
from minimom.mdc.profiles import Source
from minimom.mdc.runtime import prepare

MACHINES, SECONDS = 30, 60


def bind():
    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    return listener


async def commission(admin, directory, endpoint):
    await setup(admin)
    revision = (await workspace(admin))["revision"]
    keys, sources = {}, {}

    async def write(kind, **fields):
        nonlocal revision
        cmd = dict(revision=revision, nonce=uuid4().hex, command={"kind": kind, **fields})
        receipt = await checked(admin.post(SHOP + "/commands", json=cmd))
        revision += 1
        if kind == "device.open":
            keys[receipt["id"]] = receipt["observationKey"]
        return receipt["id"]

    spec = await write(
        "resource.save", code="M", name="加工中心", unit="台", type="machine", stationType="mill"
    )
    for index in range(MACHINES):
        name = f"BENCH-{index:02d}"
        sid = await write(
            "station.save",
            code=name,
            name=name,
            type="mill",
            angle=0,
            x=(index % 6 - 2.5) * 3.6,
            z=(index // 6 - 2) * 3.8,
        )
        aid = await write(
            "asset.save", code=name, resourceId=spec, stationId=sid, source="测试", location="A"
        )
        cid = await write(
            "device.open", stationId=sid, assetId=aid, source="测试", controller="通用", serial=name
        )
        sources[cid] = Source(
            channel=cid,
            station=sid,
            asset=aid,
            factory="main",
            name=name,
            protocol="opcua",
            endpoint=endpoint,
            namespace="urn:minimom:bench",
            profile="并发测试",
            points={k: f"{name}.{k}" for k in ("state", "program", "rpm", "loadPct", "counter", "tick")},
        )
    prepare(directory)
    (directory / "credentials.json").write_text(json.dumps(keys))
    return sources


async def exercise(admin, ua_server, sources, directory, origin):
    from asyncua import ua

    from minimom.mdc.simulator import next_second

    folders = []
    ns = await ua_server.register_namespace("urn:minimom:bench")
    for index, source in enumerate(sources.values()):
        machine = await ua_server.nodes.objects.add_object(ua.NodeId(source.name, ns), source.name)
        initial = dict(
            state="ACTIVE", program=f"O{1000 + index}", rpm=2000 + index, loadPct=0, counter=0, tick=0
        )
        folders.append(
            {k: await machine.add_variable(ua.NodeId(p, ns), k, initial[k]) for k, p in source.points.items()}
        )
    times, board_lag = [], []
    async with ua_server:
        task = asyncio.create_task(run(sources, directory, origin))
        try:
            # Give every subscriber time to receive the node directory before counting.
            await asyncio.sleep(6)
            for i in range(SECONDS):
                if task.done():
                    await task
                    pytest.fail("collector exited")
                at = await next_second()
                times.append(at)
                for index, node in enumerate(folders):
                    await node["tick"].write_value(0)
                    await node["counter"].write_value(i)
                    await node["loadPct"].write_value((index + i) % 100)
                    await node["tick"].write_value(at)
                if i % 2 == 1:
                    start = monotonic()
                    board = await checked(admin.get(SHOP + "/devices?board=1"))
                    assert len(board["stations"]) == MACHINES
                    if i > 2:
                        assert all(s["quality"] == "valid" for s in board["stations"])
                        assert len(board["trends"]) == MACHINES
                    board_lag.append((monotonic() - start) * 1000)
            await asyncio.sleep(3)
        finally:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
    print(f"Board · {len(board_lag)} reads · p95 {quantiles(board_lag, n=20)[-1]:.1f} ms")
    return times


async def test_thirty_channels(tmp_path):
    pytest.importorskip("asyncua")
    from asyncua import Server, ua

    with bind() as api:
        with bind() as plc:
            endpoint = f"opc.tcp://127.0.0.1:{plc.getsockname()[1]}/bench/"
        origin = f"http://127.0.0.1:{api.getsockname()[1]}"
        target = tmp_path / "bench.sqlite3"
        cfg = Settings(
            environment="local",
            public_origin=origin,
            ai_mode="off",
            serve_ui=False,
            database_url=SecretStr(f"sqlite+aiosqlite:///{target}"),
            mdc_directory=None,
        )
        app = create_app(cfg)
        async with app.router.lifespan_context(app), http(app) as admin:
            await app.state.database.migrate()
            sources = await commission(admin, tmp_path, endpoint)
            server = Server()
            await server.init()
            server.set_endpoint(endpoint)
            server.iserver.allow_remote_admin = False
            server.set_security_policy([ua.SecurityPolicyType.NoSecurity])
            server.set_identity_tokens([ua.AnonymousIdentityToken])
            web = uvicorn.Server(uvicorn.Config(app, lifespan="off", access_log=False, log_level="error"))
            running = asyncio.create_task(web.serve(sockets=[api]))
            try:
                times = await exercise(admin, server, sources, tmp_path, origin)
            finally:
                web.should_exit = True
                await running
    with closing(sqlite3.connect(target)) as db:
        rows = db.execute("SELECT channel_id,captured_ms,received_ms,sample FROM machine_samples").fetchall()
    lag = []
    machine_numbers = {channel: n for n, channel in enumerate(sources)}
    assert len(rows) == MACHINES * SECONDS
    assert len({(c, t) for c, t, _, _ in rows}) == len(rows)
    assert times[-1] - times[0] == (SECONDS - 1) * 1000
    for channel, at, received, data in rows:
        i = machine_numbers[channel]
        row = json.loads(data)
        assert row["rpm"] == 2000 + i and row["program"] == f"O{1000 + i}"
        assert row["state"] == "running" and row["counter"] == times.index(at)
        assert row["loadPct"] == (i + times.index(at)) % 100
        lag.append(received - at)
    print(
        f"{len(rows)} samples · receive lag ms · p50 {median(lag)} "
        f"· p95 {quantiles(lag, n=20)[-1]} · max {max(lag)}"
    )
