"""Controller permissions and policy effects on a temporary loopback lab."""

import json
import time
from contextlib import closing
from uuid import uuid4

import pytest
from test_areas import choose, login
from test_devices import panel, sample, send
from test_factory import SHOP, STAFF, checked, http, me, workspace, write
from test_factory import site as pilot_site
from test_mdc import virtual

from minimom.mdc.commission import commission
from minimom.mdc.guard import Detector, LabObserver
from minimom.mdc.guard_store import Lab, defaults
from minimom.mdc.profiles import normalize, registry
from minimom.mdc.runtime import Runtime, millis, prepare
from minimom.mdc.signals import production, signal

pilot = pilot_site


@pytest.fixture
def lab(tmp_path, monkeypatch):
    prepare(tmp_path)
    now = [millis()]
    monkeypatch.setattr(time, "time_ns", lambda: now[0] * 1_000_000)
    with closing(Runtime(tmp_path)) as runtime:
        site = virtual(1)
        store = Lab(runtime, site)
        observer = LabObserver(runtime, site)
        runtime.health(site.channel, dict(lastSource=millis(), mapping=site.mapping))

        def advance(seconds):
            frames = []
            for _ in range(seconds):
                now[0] += 1000
                runtime.health(site.channel, dict(lastSource=millis(), mapping=site.mapping))
                raw = signal(site, runtime, millis())
                row = normalize(site, raw)
                observer.evaluate(row, raw, millis())
                frames.append(row)
            return frames

        yield store, advance


def change(store, op, **input):
    config = store.policy(millis())
    return store.apply("admin", "管理员", uuid4().hex, config["revision"], dict(type=op, **input))["id"]


def save(store, mode, action, key="breakage", **settings):
    rule = defaults()["templates"][key] | dict(mode=mode, action=action, enabled=True) | settings
    change(store, "template", key=key, rule=rule)


@pytest.mark.parametrize("key", ["breakage", "overload", "chipping", "wear"])
def test_alerts_without_permit_and_legacy_diagnostics_never_request(lab, key):
    store, advance = lab
    assert not store.snapshot()["permits"]
    if key == "wear":
        with pytest.raises(ValueError, match="guard_disabled"):
            change(store, "exercise", key=key, response="normal")
        save(store, "alert", None, key)
    token = change(store, "exercise", key=key, response="normal")
    rows = advance(26)
    run = store.snapshot()["runs"][0]
    assert run["id"] == token and run["decision"] == "alert" and run["evidence"]["kind"] == key
    assert sum("incident" in row for row in rows) == 1 and not any("feedback" in row for row in rows)
    assert "requested" not in run and not run["acknowledged"]
    change(store, "permit", action="stop", level="auto")
    save(store, "auto", "stop", key)
    store.rt.schedule(store.channel, key, "admin", "legacy")
    assert not any("feedback" in r for r in advance(26))
    assert store.rt.last(store.channel)[0]["decision"] == "alert"


@pytest.mark.parametrize("decision", ["decline", "ok", "revoke", "timeout", "restart", "offline"])
def test_manual_requires_current_authority_and_current_pending_event(lab, decision):
    store, advance = lab
    change(store, "permit", action="hold", level="manual")
    with pytest.raises(ValueError, match="guard_unlicensed"):
        save(store, "auto", "hold")
    assert store.snapshot()["templates"]["breakage"]["mode"] == "alert"
    save(store, "manual", "hold")
    token = change(store, "exercise", key="breakage", response="normal")
    advance(9)
    run = store.snapshot()["runs"][0]
    assert run["deadline"] and not run.get("requested") and not run["acknowledged"]
    with pytest.raises(ValueError, match="guard_ended"):
        change(store, "decide", id="old", accept=True)
    if decision == "ok":
        change(store, "decide", id=token, accept=True)
        with pytest.raises(ValueError, match="guard_ended"):
            change(store, "decide", id=token, accept=True)
        frames = advance(11)
        assert any(r.get("feedMmMin") == 0 and r.get("rpm") and "feedback" in r for r in frames)
        latest = store.snapshot()["runs"][0]
        assert latest["verified"] and latest["moving"] and not latest["stopped"]
        return
    if decision == "decline":
        change(store, "decide", id=token, accept=False)
    if decision == "revoke":
        change(store, "permit", action="hold", level="off")
    if decision == "restart":
        store.restart()
    if decision in ("revoke", "restart"):
        assert not store.snapshot()["permits"]
        assert store.snapshot()["templates"]["breakage"]["mode"] == "alert"
    if decision == "offline":
        store.rt.health(store.channel, dict(lastSource=millis(), inputError="no_source"))
        with pytest.raises(ValueError, match="simulator_offline"):
            change(store, "decide", id=token, accept=True)
    assert not any("feedback" in r for r in advance(60))
    with pytest.raises(ValueError, match="guard_ended"):
        change(store, "decide", id=token, accept=True)


def test_ack_without_evidence_and_sensitivity(lab):
    store, advance = lab
    change(store, "permit", action="stop", level="auto")
    save(store, "auto", "stop", threshold=90, count=4)
    change(store, "exercise", key="breakage", response="normal")
    advance(20)
    assert store.snapshot()["runs"][0]["decision"] == "not_detected"
    save(store, "auto", "stop")
    change(store, "exercise", key="breakage", response="ack")
    advance(20)
    latest = store.snapshot()["runs"][0]
    assert latest["acknowledged"] and latest["end"] == "unconfirmed"
    assert not latest.get("verified") and not latest["stopped"]


@pytest.mark.parametrize(
    "condition,end",
    [
        ("stable", "complete"),
        ("rising", "complete"),
        ("alarm", "alarm"),
        ("timeout", "timeout"),
        ("gap", "gap"),
        ("rising", "revoked"),
    ],
)
def test_explicit_adaptive_round_only_affects_lab_feed(lab, condition, end):
    store, advance = lab
    settings = dict(condition=condition, target=50, floor=81)
    with pytest.raises(ValueError, match="guard_unlicensed"):
        change(store, "adaptive", settings=settings)
    change(store, "permit", action="adaptive", level="manual")
    advance(2)
    assert not store.snapshot()["runs"]
    change(store, "adaptive", settings=settings)
    rows = advance(7)
    if end == "revoked":
        change(store, "permit", action="adaptive", level="off")
    advance(26)
    assert not store.active()[0]
    run = store.snapshot()["runs"][0]
    assert run["end"] == end
    assert all(81 <= s <= 100 for _, _, s, _ in run["points"] if s is not None)
    if condition != "stable":
        assert rows[-1]["feedMmMin"] < rows[0]["feedMmMin"]
    assert all(a[2] == b[3] for a, b in zip(run["points"][:5], run["points"][1:6], strict=True))


def test_detector_rejects_mixed_tools_gaps_and_non_cutting():
    row = production("SIM-01", 18)
    for invalid in ({"tool": "T99"}, {"block": "N110"}, {"feedMmMin": 0}, {"loadPct": None}, {}):
        detector = Detector()
        for sec in range(7):
            point = row | dict(loadPct=40 if sec < 4 else 5)
            if sec == 5:
                if not invalid:
                    continue
                point.update(invalid)
            assert not detector.observe(point, sec * 1000, "", defaults()["templates"])


def test_expiry_mapping_changes_and_inflight_revocation(lab, monkeypatch):
    store, advance = lab
    change(store, "permit", action="stop", level="auto")
    save(store, "auto", "stop")
    other = store.site.model_copy(update={"asset": "replacement"})
    assert Lab(store.rt, other).snapshot()["permits"] == {}
    store.rt.health(store.channel, dict(lastSource=millis(), mapping=other.mapping))
    with pytest.raises(ValueError, match="simulator_offline"):
        change(store, "exercise", key="breakage", response="normal")
    advance(1)
    token = change(store, "exercise", key="breakage", response="normal")
    advance(7)
    assert store.trial(token)["requested"]
    change(store, "permit", action="stop", level="off")
    assert not any("feedback" in frame for frame in advance(12))
    assert not store.rt.last(store.channel)[0]["acknowledged"]
    change(store, "permit", action="stop", level="manual")
    save(store, "manual", "stop")
    expire = store.snapshot()["permits"]["stop"]["until"]
    monkeypatch.setattr(time, "time_ns", lambda: expire * 1_000_000)
    current = store.snapshot()
    assert not current["permits"] and current["templates"]["breakage"]["mode"] == "alert"
    assert current["runs"][0]["end"] == "revoked"


@pytest.mark.parametrize("reason", ["revoked", "changed"])
def test_disarm_after_acceptance_keeps_only_the_existing_feedback(lab, reason):
    store, advance = lab
    change(store, "permit", action="stop", level="auto")
    save(store, "auto", "stop")
    token = change(store, "exercise", key="breakage", response="normal")
    advance(8)
    previous = store.snapshot()["runs"][0]
    assert previous["decision"] == "accepted" and not previous["stopped"]
    if reason == "revoked":
        change(store, "permit", action="stop", level="off")
    else:
        save(store, "alert", None)
    advance(12)
    run = store.snapshot()["runs"][0]
    assert run["id"] == token and run["disarmed"] == reason and run["end"] == "verified"
    assert run["requested"] == previous["requested"] < run["acknowledged"] < run["stopped"]
    assert store.snapshot()["templates"]["breakage"]["mode"] == "alert"


@pytest.mark.parametrize("key,threshold", [("high", 65), ("rising", 55)])
def test_guard_preempts_adaptive_without_requesting_a_second_action(lab, key, threshold):
    store, advance = lab
    change(store, "permit", action="adaptive", level="manual")
    change(store, "permit", action="hold", level="auto")
    save(store, "auto", "hold", "overload", threshold=threshold, count=2)
    token = change(store, "adaptive", settings=dict(condition=key, target=60, floor=80))
    frames = advance(22)
    run = store.trial(token)
    assert run["end"] == "guard" and run["guardTrip"] == "overload"
    assert run["points"][-1][2] is None and not run.get("requested")
    assert [r["incident"]["ref"] for r in frames if "incident" in r] == [token]
    assert not store.active()[0] and not any("feedback" in r for r in frames)


def test_interruption_invalidates_adaptive_round_and_does_not_resume(lab):
    store, advance = lab
    change(store, "permit", action="adaptive", level="manual")
    token = change(store, "adaptive", settings=dict(condition="rising", target=50, floor=80))
    advance(7)
    store.rt.health(store.channel, dict(lastSource=millis(), mapping=store.binding, outputError="401"))
    signal(store.site, store.rt, millis() + 1000)
    assert store.trial(token)["end"] == "gap"
    advance(12)
    assert len(store.trial(token)["points"]) == 7 and not store.active()[0]


async def test_api_permissions_and_idempotency(pilot, tmp_path):
    app, admin = pilot
    folder = tmp_path / "lab"
    await commission(app.state.settings, folder, "main", "admin")
    app.state.mdc = registry(folder)
    app.state.mdc_directory = folder
    await me(admin)
    area = next(x["id"] for x in (await workspace(admin))["areas"] if x["code"] == "SIM-MDC")
    first, second, _ = list(app.state.mdc.values())
    path = SHOP + "/device-guard"

    def request(site, op, rev=0):
        return dict(
            stationId=site.station, channelId=site.channel, command=op, revision=rev, nonce=uuid4().hex
        )

    permit = dict(type="permit", action="hold", level="manual")
    post = request(first, permit)
    first_reply = await checked(admin.post(path, json=post))
    assert await checked(admin.post(path, json=post)) == first_reply
    await checked(admin.post(path, json=post | dict(command=permit | dict(level="auto"))), 409)
    await checked(admin.post(path, json=request(first, permit)), 409)
    await checked(admin.post(path, json=post | dict(endpoint="invalid")), 422)
    await checked(admin.post(path, json=request(second, permit | dict(action="start"))), 422)
    assert not (await panel(admin, second.station))["guard"]["permits"]
    user = {k: v for k, v in STAFF.items() if k not in ("roles", "stationIds")}
    await write(
        admin,
        "person.save",
        **user,
        assignments=[dict(areaId=area, roles=["controller", "technician"], stationIds=[first.station])],
    )
    async with http(app) as op:
        await login(op, "zhang", area)
        guard = (await panel(op, first.station))["guard"]
        assert guard["rights"] == dict(configure=True, operate=True, authorize=False)
        assert "history" not in guard
        await checked(op.post(path, json=request(first, permit, 1)), 403)
        await checked(op.post(path, json=request(second, permit)), 403)
        template = dict(
            type="template",
            key="breakage",
            rule=dict(enabled=True, threshold=62, count=2, action="hold", mode="manual"),
        )
        await checked(op.post(path, json=request(first, template, 1)))
        await checked(op.post(path, json=request(second, template)), 403)
    info = (await panel(admin, first.station))["guard"]
    assert info["templates"]["breakage"]["threshold"] == 62 and len(info["history"]) == 2
    await write(
        admin,
        "person.save",
        **(user | dict(code="G002", login="tech", name="工艺员")),
        assignments=[dict(areaId=area, roles=["technician"], stationIds=[first.station])],
    )
    async with http(app) as tech:
        await login(tech, "tech", area)
        template["rule"] = defaults()["templates"]["breakage"]
        await checked(tech.post(path, json=request(first, template, 2)), 403)
        await checked(tech.post(path, json=request(first, template | dict(key="overload"), 2)))
    await choose(admin, area)
    app.state.mdc[first.channel] = first.model_copy(update={"simulated": False})
    assert "guard" not in await panel(admin, first.station)
    await checked(admin.post(path, json=request(first, permit, 2)), 403)


async def test_manual_action_requires_open_record_and_no_previous_verification(pilot, tmp_path):
    app, admin = pilot
    folder = tmp_path / "lab"
    await commission(app.state.settings, folder, "main", "admin")
    app.state.mdc = registry(folder)
    app.state.mdc_directory = folder
    site = next(iter(app.state.mdc.values()))
    await me(admin)
    with closing(Runtime(folder)) as rt:
        store = Lab(rt, site)
        rt.health(site.channel, dict(lastSource=millis(), mapping=site.mapping))
        change(store, "permit", action="hold", level="manual")
        save(store, "manual", "hold")
        token = change(store, "exercise", key="breakage", response="normal")
        rt.mark(token, started=millis(), detected=millis())
        store.record(token, store.trial(token) | dict(deadline=millis() + 45000))
    body = dict(
        stationId=site.station,
        channelId=site.channel,
        command=dict(type="decide", id=token, accept=True),
        nonce=uuid4().hex,
        revision=2,
    )
    path = SHOP + "/device-guard"
    await checked(admin.post(path, json=body), 409)
    incident = dict(ref=token, category="breakage", policy="LAB", source="test", detail="模拟切削")
    auth = site.channel, json.loads((folder / "credentials.json").read_text())[site.channel]
    async with http(app) as sender:
        await checked(send(sender, auth, sample(1, incident=incident)))
    case = (await panel(admin, site.station))["incidents"][0]
    for step in ("request", "verify", "reopen"):
        await write(admin, "guard.act", id=case["id"], action=step, note="现场已复核")
        if step != "request":
            await checked(admin.post(path, json=body), 409)
    assert not (await panel(admin, site.station))["guard"]["runs"][0].get("requested")
