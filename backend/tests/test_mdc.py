"""V0.99.5–9. Exercise real factory boundaries using only the disposable site fixture."""

import json
from contextlib import closing
from uuid import uuid4

import pytest
from test_areas import choose, login
from test_devices import channel, machine, panel, sample, send
from test_factory import SHOP, STAFF, checked, http, me, workspace, write
from test_factory import site as _site

from minimom.factory.machine_stats import Summary
from minimom.mdc.commission import commission
from minimom.mdc.guard import LabObserver
from minimom.mdc.guard_store import Lab
from minimom.mdc.lab import EXPANSION
from minimom.mdc.outbox import WINDOW, Outbox
from minimom.mdc.profiles import Source, normalize, registry, sim_source
from minimom.mdc.runtime import Runtime, millis, prepare
from minimom.mdc.signals import CYCLES, SETUPS, production, signal

pilot = _site


def virtual(index=3):
    return sim_source(index, channel="unit", station="machine", asset="asset", factory="test")


@pytest.mark.parametrize("name", CYCLES)
def test_cycle_frequency_and_segment_load_are_distinct_from_work_reports(name):
    summary = Summary(5)
    for second in range(900):
        summary.add(second * 1000, production(name, second))
    data = summary.result()
    assert data["median"] == CYCLES[name][0]
    assert data["cycles"] + 1 == data["parts"]
    assert data["coverage"] == 100
    if name in EXPANSION:
        # The new machines include setup, inspection and recovery dwell times.
        dwell = sum(row[0] for row in SETUPS[name])
        expected = 87 * (1 - dwell / CYCLES[name].seconds)
        assert abs(data["utilization"] - expected) < 5
    else:
        assert 81 < data["utilization"] < 93
    assert len(data["comparisons"]) == 2
    if name == "VMC-05":
        assert 4 <= len(data["events"]) <= 6
        assert all(event["alarm"] == "C204 冷却液液位低" for event in data["events"])
    else:
        assert not data["events"]
    assert all(c["program"] == CYCLES[name][-1] for c in data["comparisons"])


def test_extra_machines_have_correlated_samples_and_no_control_or_task_side_effects():
    from examples.experience.expansion_parts import EXTRA_PARTS, SUPPLEMENT
    from examples.experience.kit import open_kit

    programs = {(station, p.program(i)) for p in EXTRA_PARTS for i, station in enumerate(p.stations[:2], 1)}
    assert len(programs) == 12
    assert len(open_kit(SUPPLEMENT, parts=EXTRA_PARTS)) == 6
    assert set(SETUPS) == set(EXPANSION)
    seen = set()
    for name, spec in EXPANSION.items():
        assert (name, spec.cycle.program) in programs
        before = production(name, 0)
        for i in range(1, 2 * spec.cycle.seconds + 1):
            row = production(name, i)
            seen.add((row["mode"], row["state"]))
            assert 0 <= row["counter"] - before["counter"] <= 1
            assert not {"incident", "feedback", "taskId", "control"} & row.keys()
            if row["mode"] != "auto" or row["state"] == "alarm":
                assert row["counter"] == before["counter"]
                assert row["rpm"] == row["loadPct"] == row["feedMmMin"] == row["powerKw"] == 0
            before = row
        assert before["counter"] == production(name, 0)["counter"] + 2
    assert {
        ("auto", "alarm"),
        ("auto", "running"),
        ("jog", "idle"),
        ("edit", "idle"),
        ("manual", "idle"),
        ("mdi", "idle"),
    } <= seen


def test_monitor_findings_are_distinct_from_machine_alarms():
    summary = Summary(5)
    alert = {"ref": "A", "category": "chipping"}
    summary.add(0, {"state": "running", "incident": alert})
    summary.add(1000, {"state": "running", "incident": alert})
    first = summary.result()
    assert first["incidents"] == 1 and first["alarms"] == 0 and len(first["events"]) == 1
    summary.add(2000, {"state": "alarm", "alarm": "A01", "incident": {"ref": "B", "category": "breakage"}})
    summary.add(3000, {"state": "alarm", "alarm": "A01"})
    second = summary.result()
    assert second["incidents"] == 2 and second["alarms"] == 1
    assert second["events"][0] == {"at": 2000, "alarm": "A01", "kind": "breakage"}


def test_stats_preserve_missing_values_and_exclude_unknown_periods_and_resets():
    summary = Summary(5, engineering=False)
    for sec, status, count in (
        (1, "running", 1),
        (2, "idle", 2),
        (3, "offline", None),
        (5, "unknown", None),
        (6, "running", 7),
        (8, "running", 0),
        (9, "running", 4),
        (11, "alarm", 5),
        (18, "running", 6),
    ):
        summary.add(sec * 1000, {"state": status, "counter": count, "rpm": 0})
    result = summary.result(start=0, end=24000)
    assert result["seconds"] == dict(running=6, idle=1, offline=2, unknown=1, gap=14, alarm=0)
    assert result["coverage"] == 29.2 and result["utilization"] == 85.7
    assert result["resets"] == 1 and result["jumps"] == 1 and result["parts"] == 2
    assert result["alarms"] == 1 and result["cycles"] == 0 and result["median"] is None
    assert result["missing"]["loadPct"] and not result["missing"]["rpm"]
    assert result["comparisons"] == []


@pytest.mark.parametrize(
    "scenario,response,expected",
    [
        ("breakage", "normal", "accepted"),
        ("chipping", "normal", "accepted"),
        ("chipping", "timeout", "timeout"),
        ("chipping", "reject", "rejected"),
    ],
)
def test_detector_request_and_independent_feedback_are_not_conflated(tmp_path, scenario, response, expected):
    prepare(tmp_path)
    site = virtual()
    with closing(Runtime(tmp_path)) as rt:
        lab = Lab(rt, site)
        rt.health(site.channel, dict(lastSource=millis(), mapping=site.mapping))
        lab.apply("admin", "管理员", "permit", 0, dict(type="permit", action="stop", level="auto"))
        rule = dict(
            enabled=True, threshold=65 if scenario == "breakage" else 30, count=3, mode="auto", action="stop"
        )
        lab.apply("admin", "管理员", "save", 1, dict(type="template", key=scenario, rule=rule))
        task = lab.apply(
            "admin", "管理员", "start", 2, dict(type="exercise", key=scenario, response=response)
        )["id"]
        watch = LabObserver(rt, site)
        start = millis()
        events, feedback = [], []
        for i in range(21):
            at = start + i * 1000
            rt.health(site.channel, dict(lastSource=at, mapping=site.mapping))
            raw = signal(site, rt, at)
            row = normalize(site, raw)
            if scenario == "chipping":
                for key in ("experiment", "event", "eventRef"):
                    if key in raw:
                        raw[key] = raw[key].upper()
            watch.evaluate(row, raw, at)
            if "incident" in row:
                events.append(row["incident"])
            if "feedback" in row:
                feedback.append(row["feedback"]["state"])
        run = rt.last(site.channel)[0]
        assert len(events) == 1 and events[0]["ref"] == task
        assert events[0]["category"] == ("breakage" if scenario == "breakage" else "chipping")
        assert run["decision"] == expected and run["detected"] == start + 6000 and run["finished"]
        if expected == "accepted":
            assert run["detected"] < run["acknowledged"] < run["moving"] < run["stopped"]
            assert feedback == ["moving", "stopped"]
        else:
            assert not (run["moving"] or run["stopped"] or feedback)
            assert bool(run["acknowledged"]) == (response == "reject")


def test_reference_is_80_seconds_with_gaps_and_does_not_create_fake_zeroes(tmp_path):
    prepare(tmp_path)
    site = virtual()
    with closing(Runtime(tmp_path)) as rt:
        token = rt.schedule(site.channel, "reference", "admin", "fixture")
        watch = LabObserver(rt, site)
        summary = Summary(5)
        start = millis()
        for i in range(81):
            at = start + i * 1000
            frame = signal(site, rt, at)
            if frame is None:
                continue
            sample = normalize(site, frame)
            watch.evaluate(sample, frame, at)
            summary.add(at, sample)
            if i in (53, 55, 57):
                assert (sample.get("incident") or sample["feedback"])["ref"] == token
        r = summary.result()
        assert r["samples"] == 74 and r["seconds"]["running"] == 45
        assert r["seconds"]["idle"] == 13 and r["seconds"]["alarm"] == 8
        assert r["coverage"] == 82.5 and r["utilization"] == 68.2
        assert r["missing"]["loadPct"] > 0
        assert len(rt.last(site.channel)) == 1


def test_outbox_survives_restart_expiry_and_replay(tmp_path):
    at = millis()
    with closing(Outbox(tmp_path)) as q:
        assert q.append("1", at - WINDOW - 2, dict(state="running"))
        assert q.append("1", at, dict(state="running", rpm=0))
        assert not q.append("1", at, dict(state="alarm"))
        assert q.append("2", at, dict(state="offline"))
    with closing(Outbox(tmp_path)) as q:
        assert q.stats("1")["pending"] == 2 and q.expire("1", at) == 1
        batch = q.batch("1")
        assert len(batch) == 1 and batch[0]["rpm"] == 0
        with pytest.raises(ValueError):
            q.confirm("1", batch, dict(accepted=0, duplicates=0, late=0), at)
        assert q.batch("1") == batch
        q.confirm("1", batch, dict(accepted=0, duplicates=1, late=0), at + 1)
        assert not q.batch("1") and q.stats("1")["duplicates"] == 1 and q.stats("1")["quarantined"] == 1
        assert q.stats("2")["pending"] == 1 and not q.append("1", at - 2, dict(state="idle"))


async def test_real_channel_templates_not_activated_as_simulation(pilot):
    app, a = pilot
    sid, aid, _ = await machine(a)
    auth = await channel(a, sid, aid)
    fields = dict(stationId=sid, channelId=auth[0])
    info = await checked(a.get(SHOP + "/device-diagnostics", params=fields))
    assert info["quality"] == "missing"
    assert "health" not in info and auth[1] not in json.dumps(info)
    assert set(info["templates"]) == {"OPC UA", "MTConnect"}
    for profile in info["templates"].values():
        site = Source.model_validate(profile)
        assert not site.simulated and site.channel == auth[0] and site.station == sid and site.asset == aid
        assert "change-me.invalid" in site.endpoint
    await checked(
        a.post(SHOP + "/device-simulation", json={**fields, "scenario": "offline", "nonce": uuid4().hex}), 403
    )
    await checked(a.get(SHOP + "/device-statistics", params={**fields, "seconds": 300}), 422)
    assert (await panel(a, sid))["samples"] == []


async def test_trend_window_uses_seconds_on_fast_machine(pilot):
    app, admin = pilot
    sid, aid, _ = await machine(admin)
    auth = await channel(admin, sid, aid)
    async with http(app) as sender:
        for batch in range(0, 360, 120):
            readings = [sample(i, (i - 359) / 4, loadPct=i % 100) for i in range(batch, batch + 120)]
            await checked(send(sender, auth, *readings))
    info = await checked(admin.get(SHOP + "/devices", params={"stationId": sid, "window": 60}))
    assert 241 <= len(info["samples"]) <= 245
    assert info["samples"][-1]["seq"] == 359
    assert info["samples"][0]["seq"] <= 119
    assert len((await panel(admin, sid))["samples"]) == 120


async def test_commission_reentry_real_ingestion_permissions_and_nonce(tmp_path, pilot):
    app, a = pilot
    folder = tmp_path / "lab"
    origin = (await workspace(a))["areas"][0]["id"]
    assert await commission(app.state.settings, folder, "main", "admin")
    assert not await commission(app.state.settings, folder, "main", "admin")
    app.state.mdc = registry(folder)
    app.state.mdc_directory = folder
    private = folder / "credentials.json"
    assert private.stat().st_mode & 0o077 == 0
    credentials = json.loads(private.read_text())
    await me(a)
    area = next(x["id"] for x in (await workspace(a))["areas"] if x["code"] == "SIM-MDC")
    await choose(a, area)
    space = await workspace(a)
    assert len(space["stations"]) == len(space["channels"]) == len(space["tasks"]) == 3
    assert all(x["state"] == "running" and x["done"] == 0 for x in space["tasks"])
    assert len(space["orders"]) == 1 and all(x["adapter"]["simulated"] for x in space["channels"])
    items = list(app.state.mdc.values())
    site = items[0]
    sid = site.station
    fields = dict(stationId=sid, channelId=site.channel)
    command = {**fields, "nonce": uuid4().hex, "scenario": "chipping"}
    path = SHOP + "/device-simulation"
    await checked(a.post(path, json=command), 503)
    with closing(Runtime(folder)) as rt:
        for error in (dict(inputError="network"), dict(outputError="401"), dict(lastSource=millis() - 10000)):
            rt.health(site.channel, {"lastSource": millis(), **error})
            await checked(a.post(path, json=command), 503)
        rt.health(site.channel, dict(disabled=False, period=1, sent=2, lastSource=millis()))
    scope = a.headers.pop("X-MiniMOM-Scope")
    await checked(a.post(path, json=command), 428)
    a.headers["X-MiniMOM-Scope"] = scope
    await checked(a.post(path, json={**command, "endpoint": "opc.tcp://not-used.invalid"}), 422)
    await checked(a.post(path, json={**command, "scenario": "stop"}), 422)
    await checked(a.post(path, json={**command, "scenario": "reference"}), 422)
    await checked(a.post(path, json={**command, "stationId": items[1].station}), 409)
    first = await checked(a.post(path, json=command))
    assert await checked(a.post(path, json=command)) == first
    await checked(a.post(path, json={**command, "scenario": "timeout"}), 409)
    await checked(a.post(path, json={**command, "nonce": uuid4().hex}), 409)
    await checked(a.post(path, json={**command, "nonce": uuid4().hex, "scenario": "production"}))
    async with http(app) as sender:
        for start in (0, 120, 240):
            rows = [
                sample(i, i - 359, program="O4201", block="N0003", loadPct=45, rpm=1200, mode="mdi")
                for i in range(start, start + 120)
            ]
            await checked(send(sender, (site.channel, credentials[site.channel]), *rows))
    info = await checked(a.get(SHOP + "/devices", params={"stationId": sid, "window": 360}))
    assert info["adapter"]["simulated"] and len(info["samples"]) == 360
    assert info["health"]["connected"] and len(info["trials"]) == 2
    await checked(a.get(SHOP + "/devices", params={"stationId": sid, "window": 9999}), 422)
    await checked(a.get(SHOP + "/devices", params={"stationId": sid, "board": 1}), 422)
    b = await checked(a.get(SHOP + "/devices?board=1"))
    assert 50 <= len(b["trends"][sid]) <= 61 and b["trends"][items[1].station] == []
    diagnostics = await checked(a.get(SHOP + "/device-diagnostics", params=fields))
    assert diagnostics["templates"] == {} and diagnostics["seq"] == 359
    assert not any(secret in json.dumps(diagnostics) for secret in credentials.values())
    report = await checked(a.get(SHOP + "/device-statistics", params={**fields, "seconds": 900}))
    assert report["channelId"] == site.channel
    await choose(a, origin)
    await checked(a.get(SHOP + "/device-diagnostics", params=fields), 403)
    await checked(a.get(SHOP + "/device-statistics", params={**fields, "seconds": 900}), 403)
    await checked(a.post(path, json=command), 403)
    assert (await checked(a.get(SHOP + "/devices?board=1")))["stations"] == []
    await choose(a, None)
    user = {k: v for k, v in STAFF.items() if k not in ("roles", "stationIds")}
    await write(
        a, "person.save", **user, assignments=[dict(areaId=area, roles=["operator"], stationIds=[sid])]
    )
    async with http(app) as op:
        await login(op, "zhang", area)
        await checked(op.get(SHOP + "/device-diagnostics", params=fields), 403)
        await checked(op.post(path, json=command), 403)
        b = await checked(op.get(SHOP + "/devices?board=1"))
        assert len(b["stations"]) == 1 and set(b["trends"]) == {sid}
        assert "program" not in b["stations"][0]["readings"]
        summary = await checked(op.get(SHOP + "/devices"))
        assert summary["stations"][0]["readings"]["mode"] == "mdi"
        assert "program" not in summary["stations"][0]["readings"]
        current = await panel(op, sid)
        assert "trials" not in current and "health" not in current
        assert not any(current["guard"]["rights"].values())
        assert "history" not in current["guard"]
        await checked(
            op.post(
                SHOP + "/device-guard",
                json={
                    **fields,
                    "nonce": uuid4().hex,
                    "revision": 0,
                    "command": dict(type="permit", action="hold", level="manual"),
                },
            ),
            403,
        )


async def test_commission_records_are_bound_to_samples_and_mapping(pilot):
    from test_devices import envelope

    app, a = pilot
    sid, aid, _ = await machine(a)
    auth = await channel(a, sid, aid)
    fields = dict(stationId=sid, channelId=auth[0])
    mc = "edge-opcua-protected-" + "0" * 24
    selected = {
        **fields,
        "mapping": mc,
        "seq": 3,
        "comparisons": {"state": "match", "rpm": "different"},
        "note": "首轮，转速待复核",
    }
    path = SHOP + "/commands"
    async with http(app) as sender:
        await checked(
            send(
                sender,
                auth,
                sample(1, -46, mapping=mc),
                sample(2, -12, state="offline", mapping=mc),
                sample(3, -2, mapping=mc, program="PRIVATE", rpm=100),
                sample(4, -1, mapping=mc, rpm=200),
            )
        )
        cmd = await envelope(a, "device.check", **selected)
        for code, patch in (
            (422, {"comparisons": {"state": "match", "program": "match"}}),
            (422, {"comparisons": {"state": "match", "feedMmMin": "match"}}),
            (409, {"seq": 2}),
            (409, {"mapping": "other"}),
        ):
            await checked(a.post(path, json={**cmd, "command": {**cmd["command"], **patch}}), code)
        await checked(a.post(path, json=cmd))
        assert (await checked(a.post(path, json=cmd)))["replay"]
        read = await checked(a.get(SHOP + "/device-diagnostics", params=fields))
        assert read["commission"]["kind"] == "edge"
        [record] = read["commission"]["records"]
        assert record["seq"] == 3 and record["operator"] and record["points"][-1]["value"] == 100
        assert record["offline"] == 1 and record["gaps"] == 1 and record["maxGapMs"] > 30000
        assert "PRIVATE" not in json.dumps(record)
        site = sim_source(1, channel=auth[0], station=sid, asset=aid, factory="main")
        await checked(send(sender, auth, sample(5, mapping=site.mapping, rpm=200)))
        await checked(a.post(path, json=await envelope(a, "device.check", **selected)), 409)
        await write(a, "device.check", **{**selected, "seq": 5, "mapping": site.mapping})
        new = await checked(a.get(SHOP + "/device-diagnostics", params=fields))
        assert [x["kind"] for x in new["commission"]["records"]] == ["sim", "edge"]
        assert new["commission"]["records"][0]["changed"]
        await checked(send(sender, auth, sample(6, 1, state="offline", mapping=site.mapping)))
        await checked(
            a.post(
                path,
                json=await envelope(a, "device.check", **{**selected, "seq": 5, "mapping": site.mapping}),
            ),
            409,
        )


async def test_remote_reader_flags_are_consistent_and_production_declines_simulated_batches(
    pilot, monkeypatch
):
    app, a = pilot
    sid, aid, _ = await machine(a)
    auth = await channel(a, sid, aid)
    sim, edge = "sim-opcua-plain-" + "0" * 24, "edge-opcua-protected-" + "a" * 24
    params = {"stationId": sid, "channelId": auth[0]}
    async with http(app) as gateway:
        await checked(send(gateway, auth, sample(1, -2, mapping=sim)))
        info = await checked(a.get(SHOP + "/device-diagnostics", params=params))
        assert info["adapter"]["remote"] and info["adapter"]["simulated"]
        assert "health" not in info and "trials" not in info
        assert (await workspace(a))["channels"][0]["adapter"] == info["adapter"]
        assert (await checked(a.get(SHOP + "/wallboard")))["stations"][0]["signal"]["simulated"]
        monkeypatch.setattr(
            app.state, "settings", app.state.settings.model_copy(update={"environment": "production"})
        )
        await checked(send(gateway, auth, sample(2, -1, mapping=edge), sample(3, mapping=sim)), 403)
        assert [x["seq"] for x in (await panel(a, sid))["samples"]] == [1]
        await checked(send(gateway, auth, sample(2, mapping=edge)))
        assert not (await checked(a.get(SHOP + "/wallboard")))["stations"][0]["signal"]["simulated"]
        assert (await panel(a, sid))["adapter"]["protocol"] == "OPC UA"
        assert not (await workspace(a))["channels"][0]["adapter"]["simulated"]
