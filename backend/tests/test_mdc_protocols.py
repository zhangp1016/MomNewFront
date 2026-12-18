"""Mapping, XML, spool and protocol behavior without a machine or any network access."""

import asyncio
import json
from contextlib import closing
from xml.etree import ElementTree

import httpx
import pytest
from pydantic import ValidationError

from minimom.errors import Problem
from minimom.mdc import collector
from minimom.mdc.collector import Collector
from minimom.mdc.outbox import Outbox
from minimom.mdc.profiles import Source, local_sources, normalize, registry, sim_source
from minimom.mdc.runtime import Runtime, millis, prepare


def source(index=2):
    return sim_source(index, channel="channel", station="station", asset="asset", factory="main")


def test_mapping_handles_units_enums_program_and_partial_observations():
    site = source().model_copy(update={"states": {"1": "running"}, "modes": {"manual_x": "jog"}})
    values = normalize(
        site,
        {
            "state": "1",
            "mode": "manual_x",
            "powerKw": "4750",
            "feedMmMin": 4.5,
            "loadPct": "UNAVAILABLE",
            "tool": "T01",
            "program": "MixCase",
            "block": "N42",
            "counter": "22.0",
            "rpm": "0",
        },
    )
    assert values == dict(
        state="running",
        mode="jog",
        powerKw=4.75,
        feedMmMin=270,
        rpm=0,
        tool="T01",
        program="MixCase",
        block="N42",
        counter=22,
    )
    assert normalize(site, {"state": "ACTIVE", "availability": "UNAVAILABLE", "rpm": 1000}) == {
        "state": "offline"
    }
    assert normalize(
        site, {"state": "UNAVAILABLE", "rpm": "nan", "counter": 5.5, "loadPct": -1, "powerKw": float("inf")}
    ) == {"state": "unknown"}
    assert normalize(site, {"state": "READY", "mode": "AUTOMATIC"}) == {"state": "idle", "mode": "auto"}


@pytest.mark.parametrize(
    "changes",
    [
        {"endpoint": "https://example.invalid"},
        {"endpoint": "http://user:password@127.0.0.1"},
        {"endpoint": "http://127.0.0.1/path?put=1"},
        {"points": {"state": "same", "tick": "same"}},
        {"points": {"tick": "only"}},
        {"command": "stop"},
        {"scale": {"rpm": -2}},
        {"device": "../etc"},
    ],
)
def test_malformed_or_nonlocal_fixture_refused(changes):
    with pytest.raises(ValidationError):
        Source.model_validate({**source().model_dump(), **changes})


def test_mtconnect_availability_cursor_and_age(monkeypatch):
    pytest.importorskip("defusedxml")
    from minimom.mdc import mt_reader as mt

    monkeypatch.setattr(mt, "millis", lambda: 1797552001000)
    xml = ElementTree.fromstring
    probe = xml("""<doc><Device name="SIM-02">
      <DataItem id="av" type="AVAILABILITY"/><DataItem id="e" name="state"/>
      <DataItem id="r" name="rpm"/><DataItem id="time" name="tick"/>
    </Device></doc>""")
    fields = mt.mapping(probe, source())
    baseline = xml("""<doc>
      <Execution dataItemId="e" sequence="4">ACTIVE</Execution>
      <Speed dataItemId="r" sequence="5">1744</Speed>
      <Clock dataItemId="time" sequence="6">1797552000000</Clock>
      <Clock dataItemId="other" sequence="9">0</Clock>
    </doc>""")
    snapshot = {}
    frames = mt.decode(baseline, fields, snapshot, baseline=True)
    assert len(frames) == 1 and frames[0][0] == 1797552000000 and frames[0][1]["rpm"] == "1744"
    delta = xml("""<doc>
      <Clock dataItemId="time" sequence="14">1797552002000</Clock>
      <Speed dataItemId="r" sequence="9">UNAVAILABLE</Speed>
      <Clock dataItemId="time" sequence="11">1797552001000</Clock>
      <Availability dataItemId="av" sequence="13">UNAVAILABLE</Availability>
    </doc>""")
    a, b = mt.decode(delta, fields, snapshot)
    assert a[0] < b[0] and "rpm" not in a[1] and "availability" not in a[1]
    assert normalize(source(), b[1]) == {"state": "offline"}
    with pytest.raises(ValueError):
        mt.mapping(xml('<doc><Device name="SIM-02"/><Device name="SIM-02"/></doc>'), source())
    observed = {}
    values = {}
    fields = {"e": "state", "r": "rpm"}
    root = xml("""<doc>
      <Execution dataItemId="e" timestamp="2026-12-18T00:00:00Z" sequence="1">ACTIVE</Execution>
      <Speed dataItemId="r" timestamp="2026-12-18T00:00:00Z" sequence="2">1200</Speed>
    </doc>""")
    assert mt.decode(root, fields, values, observed=observed, max_age=5)[0][1]["rpm"] == "1200"
    monkeypatch.setattr(mt, "millis", lambda: 1797552010000)
    latest = mt.decode(xml("<doc/>"), fields, values, observed=observed, max_age=5)
    assert normalize(source(), latest[0][1]) == {"state": "unknown"}


async def test_reject_ambiguous_and_oversized_agent_replies():
    pytest.importorskip("defusedxml")
    from minimom.mdc.mt_reader import document

    replies = [
        b'<!DOCTYPE root [<!ENTITY a "test">]><root><Header/></root>',
        b"<doc><stream/></doc>",
        b"<MTConnectError><Header/></MTConnectError>",
        b"a" * 2097153,
    ]

    def reply(request):
        assert request.method == "GET"
        return httpx.Response(200, content=replies.pop(0))

    async with httpx.AsyncClient(
        base_url="http://agent.invalid", transport=httpx.MockTransport(reply)
    ) as client:
        for _ in range(4):
            with pytest.raises(ValueError):
                await document(client, "current")


async def test_rejected_batch_isolated_and_channel_revocation_is_local(tmp_path):
    prepare(tmp_path)
    site = source()
    with closing(Outbox(tmp_path)) as store, closing(Runtime(tmp_path)) as rt:
        job = Collector(site, store, rt, ("http://localhost", site.channel, "a" * 64))
        now = millis()
        job.append(now - 2000, {"state": "READY"})
        job.append(now - 1000, {"state": "ACTIVE"})
        job.append(now, {"state": "ACTIVE"})
        store.append("other", now, {"state": "idle"})
        replies = iter((409, 409, 200, 401))

        def reply(request):
            code = next(replies)
            return httpx.Response(code, json={"accepted": 1, "duplicates": 0, "late": 0, "receivedAt": "ok"})

        with httpx.Client(transport=httpx.MockTransport(reply)) as client:
            await asyncio.wait_for(job.send(client), timeout=4)
        assert job.disabled
        stats = store.stats(site.channel)
        assert stats["quarantined"] == 1 and stats["pending"] == 1 and stats["sent"] == 1
        assert len(store.batch("other")) == 1


def test_partial_configuration_excludes_both_duplicates_and_keeps_healthy_channels(tmp_path, caplog):
    path = tmp_path / "sources.json"
    template = source().model_dump()
    other = {**template, "channel": "other", "name": "fresh", "simulated": False}
    invalid = {**other, "channel": "broken", "name": "broken", "endpoint": "http://do-not-log:pw@bad"}
    path.write_text(json.dumps([template, template, invalid, other]))
    with pytest.raises(ValueError):
        registry(tmp_path)
    assert list(local_sources(tmp_path)) == ["other"]
    assert "do-not-log" not in caplog.text
    path.write_text("{")
    assert local_sources(tmp_path) == {}


async def test_one_bad_credential_or_placeholder_does_not_stop_other_machines(tmp_path, monkeypatch):
    prepare(tmp_path)
    site = source()
    sites = {
        "missing": site.model_copy(update={"channel": "missing", "name": "missing"}),
        "placeholder": site.model_copy(
            update={
                "channel": "placeholder",
                "name": "placeholder",
                "simulated": False,
                "endpoint": "http://unconfigured.invalid",
            }
        ),
        site.channel: site,
    }
    (tmp_path / "credentials.json").write_text(
        json.dumps({k: "a" * 64 for k in ("placeholder", site.channel)})
    )
    called = []
    original = collector.reader

    def fake_reader(s):
        if s.channel == "placeholder":
            return original(s)
        return "test"

    async def record(job, stream):
        called.append(job.channel)
        assert stream == "test"
        with pytest.raises(Problem, match="collector_already_running"):
            with collector.exclusive_collector(tmp_path):
                pytest.fail("duplicate process acquired the lock")

    monkeypatch.setattr(collector, "reader", fake_reader)
    monkeypatch.setattr(Collector, "run", record)
    await collector.run(sites, tmp_path, "http://localhost")
    assert called == [site.channel]
    with closing(Runtime(tmp_path)) as rt:
        for name in ("missing", "placeholder"):
            assert rt.summary(name)["inputError"] == "configuration"
    with collector.exclusive_collector(tmp_path):
        pass
