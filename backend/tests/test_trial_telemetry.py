"""Exercise the optional simulator output without touching either installed workshop."""

import asyncio
import json
from contextlib import closing

import httpx
import pytest
from pydantic import ValidationError
from test_devices import channel, machine, panel, sample, send
from test_factory import checked, http
from test_factory import site as _site
from test_lan_trial import trial
from test_mdc_protocols import source

from minimom.app import create_app
from minimom.config import Settings
from minimom.factory.tables import MachineChannel
from minimom.mdc.collector import Collector, trial_outputs
from minimom.mdc.outbox import Outbox
from minimom.mdc.runtime import Runtime, millis, prepare

pilot = _site
LOCAL = "http://127.0.0.1:8100"
INTAKE = "http://127.0.0.1:18101"
SIM = "sim-opcua-plain-" + "0" * 24


def test_loopback_is_separate_and_opt_in():
    assert trial().trial_simulator_origin is None
    enabled = trial(trial_simulator_port=18101)
    assert enabled.trial_simulator_origin == INTAKE and INTAKE not in enabled.allowed_origins
    assert enabled.local_lab is None
    for port in (0, 8443, 65536):
        with pytest.raises(ValidationError):
            trial(trial_simulator_port=port)
    with pytest.raises(ValidationError):
        Settings(trial_simulator_port=18101)
    with pytest.raises(ValidationError):
        trial(environment="production", public_origin="https://mom.invalid", trial_simulator_port=18101)


async def test_loopback_only_pinned_simulated_observations(pilot):
    app, admin = pilot
    sid, aid, _ = await machine(admin)
    auth = await channel(admin, sid, aid)
    async with http(app) as initial:
        await checked(send(initial, auth, sample(1, -3, mapping=SIM)))
    async with app.state.database.transaction() as db:
        binding = await db.get(MachineChannel, auth[0])
        binding.source = "模拟采集 · OPC UA"
    # Use the migrated SQLite test fixture for the HTTP policy. Real trials require PostgreSQL.
    cfg = trial(trial_simulator_port=18101).model_copy(
        update={"database_url": app.state.settings.database_url}
    )
    deployed = create_app(cfg)
    async with (
        deployed.router.lifespan_context(deployed),
        http(deployed) as public,
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=deployed), base_url=INTAKE, headers={"Origin": INTAKE}
        ) as local,
    ):
        row = sample(2, -1, mapping=SIM, rpm=4200)
        await checked(local.get("/health/ready"), 400)
        await checked(local.post("/api/v1/account/login", json={}), 400)
        await checked(send(public, auth, row), 403)
        await checked(send(public, auth, sample(2)), 403)
        await checked(send(local, (auth[0], "a" * 64), row), 401)
        await checked(send(local, auth, sample(2)), 403)
        await checked(send(local, auth, row, sample(3, mapping=SIM.replace("0", "1"))), 403)
        local.headers["Origin"] = cfg.public_origin
        await checked(send(local, auth, row), 403)
        local.headers["Origin"] = INTAKE
        assert (await checked(send(local, auth, row)))["accepted"] == 1
        assert (await checked(send(local, auth, row)))["duplicates"] == 1
    assert [s["seq"] for s in (await panel(admin, sid))["samples"]] == [1, 2]


def test_trial_output_requires_a_local_simulator_and_its_own_key(tmp_path, caplog):
    s = source()
    path = tmp_path / "trial-output.json"
    keys = {s.channel: "a" * 64}

    def read(site=s, origin=LOCAL):
        return trial_outputs(tmp_path, {site.channel: site}, origin, keys)

    def configure(url=INTAKE, token="b" * 64, mapping=s.mapping):
        entry = {"key": token, "mapping": mapping}
        path.write_text(json.dumps({"origin": url, "channels": {s.channel: entry}}))
        path.chmod(0o600)

    assert read() == {}
    configure()
    assert read() == {s.channel: (INTAKE, s.channel, "b" * 64)}
    assert not read(s.model_copy(update={"simulated": False}))
    assert not read(origin="https://example.invalid")
    path.chmod(0o644)
    assert not read()
    for target in (LOCAL, "http://192.168.1.1:18101", "https://example.invalid"):
        configure(target)
        assert not read()
    configure(token=keys[s.channel])
    assert not read()
    configure(mapping="changed")
    assert not read()
    assert "b" * 64 not in caplog.text and "a" * 64 not in caplog.text


def test_shared_payload_acknowledged_separately_across_restart(tmp_path):
    prepare(tmp_path)
    s = source()
    primary = (LOCAL, s.channel, "a" * 64)
    second = (INTAKE, s.channel, "b" * 64)
    with closing(Outbox(tmp_path)) as q, closing(Runtime(tmp_path)) as rt:
        job = Collector(s, q, rt, primary, second)
        stamp = millis()
        job.append(stamp, {"state": "ACTIVE", "rpm": 2200})
        job.append(stamp, {"state": "ACTIVE", "rpm": 1200})
        first = q.batch(s.channel)
        assert len(first) == 1 and q.batch(job.trial.channel) == first
        q.confirm(s.channel, first, {"accepted": 1, "duplicates": 0, "late": 0}, stamp)
    with closing(Outbox(tmp_path)) as q:
        assert not q.batch(s.channel)
        assert q.batch(job.trial.channel) == first
        assert first[0]["mapping"] == s.mapping and first[0]["rpm"] == 2200


@pytest.mark.parametrize("blocked", ["primary", "trial"])
async def test_output_failure_does_not_stop_other_destination(tmp_path, monkeypatch, blocked):
    prepare(tmp_path)
    s = source()
    with closing(Outbox(tmp_path)) as q, closing(Runtime(tmp_path)) as rt:
        job = Collector(s, q, rt, (LOCAL, s.channel, "a" * 64), (INTAKE, s.channel, "b" * 64))
        bad, good = (job, job.trial) if blocked == "primary" else (job.trial, job)
        stamp = millis()
        job.append(stamp - 1000, {"state": "ACTIVE"})

        def refuse(request):
            return httpx.Response(403)

        def success(request):
            assert request.headers["authorization"] == "Bearer " + good.destination[2]
            assert json.loads(request.content)["channelId"] == s.channel
            return httpx.Response(200, json=dict(accepted=2, duplicates=0, late=0, receivedAt="ok"))

        with httpx.Client(transport=httpx.MockTransport(refuse)) as client:
            await asyncio.wait_for(bad.send(client), 3)
        assert bad.disabled and not good.disabled
        job.append(stamp, {"state": "READY"})
        assert len(q.batch(good.channel)) == 2 and len(q.batch(bad.channel)) == 1
        ack = asyncio.Event()
        confirm = q.confirm

        def confirmed(*args):
            confirm(*args)
            ack.set()

        monkeypatch.setattr(q, "confirm", confirmed)
        with httpx.Client(transport=httpx.MockTransport(success)) as client:
            task = asyncio.create_task(good.send(client))
            try:
                await asyncio.wait_for(ack.wait(), 3)
            finally:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
        assert q.stats(good.channel)["sent"] == 2 and q.stats(bad.channel)["pending"] == 1


async def test_transient_outage_retries_without_blocking_8100(tmp_path, monkeypatch):
    prepare(tmp_path)
    s = source()
    with closing(Outbox(tmp_path)) as q, closing(Runtime(tmp_path)) as rt:
        job = Collector(s, q, rt, (LOCAL, s.channel, "a" * 64), (INTAKE, s.channel, "b" * 64))
        job.append(millis(), {"state": "ACTIVE", "rpm": 3200})
        failed = asyncio.Event()
        loop = asyncio.get_running_loop()
        ack = {key: asyncio.Event() for key in (s.channel, job.trial.channel)}
        confirm = q.confirm
        requests = []

        def confirmed(key, *args):
            confirm(key, *args)
            ack[key].set()

        def reply(request):
            requests.append(json.loads(request.content))
            if request.url.port == 18101 and not failed.is_set():
                loop.call_soon_threadsafe(failed.set)
                return httpx.Response(503)
            return httpx.Response(200, json=dict(accepted=1, duplicates=0, late=0, receivedAt="ok"))

        monkeypatch.setattr(q, "confirm", confirmed)
        with (
            httpx.Client(transport=httpx.MockTransport(reply)) as primary,
            httpx.Client(transport=httpx.MockTransport(reply)) as mirror,
        ):
            tasks = [asyncio.create_task(job.send(primary)), asyncio.create_task(job.trial.send(mirror))]
            try:
                async with asyncio.timeout(5):
                    await failed.wait()
                    await ack[s.channel].wait()
                    await ack[job.trial.channel].wait()
            finally:
                for task in tasks:
                    task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)
        assert len(requests) == 3 and requests[0] == requests[1] == requests[2]
        assert all(q.stats(key)["sent"] == 1 and not q.batch(key) for key in ack)
