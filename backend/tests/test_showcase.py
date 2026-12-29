"""Regression tests for the optional training kit, independent of all live data."""

import json
import re
import sqlite3
from contextlib import closing
from io import BytesIO
from types import SimpleNamespace

import pypdfium2 as pdf
import pytest
from PIL import Image

from examples.experience.kit import open_kit
from examples.showcase.install import profile
from examples.showcase.library import read_models
from examples.showcase.operations import inspection_plan
from examples.showcase.orders import BOOK
from examples.showcase.parts import BY_CODE, INCOMING, PARTS, SIGNOFF
from examples.showcase.routing import KIT, bundle, listing
from minimom.mdc.guard import Detector
from minimom.mdc.guard_store import defaults
from minimom.mdc.profiles import virtual_source
from minimom.mdc.showcase import Demonstrator
from minimom.mdc.signals import production, signal


def test_pack_matches_process_plans():
    packs = bundle()
    packs.update(open_kit(KIT.with_name("incoming.zip"), parts=(INCOMING,), program_listing=listing))
    packs.update(
        open_kit(KIT.with_name("signoff.zip"), parts=(SIGNOFF,), process_only=True, program_listing=listing)
    )
    models = read_models()
    assert len(models) == 37
    for p in (*PARTS, INCOMING, SIGNOFF):
        docs = packs[p.key]
        if p != SIGNOFF:
            assert len(docs) == 9
            with Image.open(BytesIO(docs["image"][2])) as photo:
                assert photo.format == "JPEG" and photo.size == (1500, 1000)
                photo.verify()
            assert b"MANIFOLD_SOLID_BREP" in docs["model"][2]
        else:
            assert set(docs) == {"nc1", "nc2", "step1", "step2", "quality", "route"}
        assert "RM-" + p.code in models and "MC-" + p.stations[0] in models
        for _, name, data in docs.values():
            if name.endswith(".pdf"):
                with pdf.PdfDocument(data) as book:
                    assert len(book) == 1
                    page = book[0]
                    size = tuple(round(i * 25.4 / 72) for i in page.get_size())
                    assert size == ((420, 297) if "DWG" in name else (297, 210))
                    txt = page.get_textpage().get_text_range()
                    assert p.ref in txt and "禁止投产" in txt
        for stage in (1, 2):
            lines = docs[f"nc{stage}"][2].decode("ascii").splitlines()
            assert "DO NOT RUN" in lines[2]
            assert [s for s in lines if not re.fullmatch(r"\([^()]*\)", s)] == [
                "%",
                p.program(stage),
                "N0010 M30",
                "%",
            ]
        assert len(inspection_plan(p)["checks"]) == 3
    assert INCOMING.slots[-1] == 13 and BY_CODE["B-705"].slots[-1] == 11
    assert BY_CODE[SIGNOFF.code].key != SIGNOFF.key and SIGNOFF.drawing == "A"
    assert [n for n, *_ in BOOK] == list(range(1041, 1065))
    for _, items, _, _ in BOOK:
        assert len({BY_CODE[code].customer for code, _ in items}) == 1


@pytest.fixture
def bench(tmp_path):
    folder = tmp_path / "mdc"
    folder.mkdir()
    assert Demonstrator.load(folder) is None
    (folder / "showcase.json").write_text(json.dumps(profile()))
    demo = Demonstrator.load(folder)
    site = virtual_source("VMC-05", channel="c", station="s", asset="a", factory="main")
    with closing(sqlite3.connect(tmp_path / "minimom.sqlite3", isolation_level=None)) as db:
        db.executescript("""
        create table factories(id,name);
        insert into factories values ('main','星桥精密');
        create table business_changes(workshop_id,action);
        insert into business_changes values ('main','showcase.install');
        create table stations(id,code,workshop_id,active);
        insert into stations values ('s','VMC-05','main',1);
        create table assets(id,station_id,active,workshop_id);
        insert into assets values ('a','s',1,'main');
        create table machine_channels(id,workshop_id,active_station,station_id,asset_id,source,
            serial,last_sample,revoked_at);
        create table machine_samples(channel_id,captured_ms,sample);
        insert into machine_channels values ('c','main','s','s','a','模拟采集 · OPC UA',
            'VMC-05','{"counter":17}',null);
        create table tasks(id,state,station_id,done,batch_id,sequence,workshop_id);
        insert into tasks values ('t','running','s',1,'b',0,'main');
        create table batches(id,first_article,technical_hold,version_id,workshop_id);
        insert into batches values ('b','pending',null,'v','main');
        create table process_versions(id,operations,workshop_id);
        insert into process_versions values ('v','[{"fileIds":["f"]}]','main');
        create table file_revisions(id,kind,name,workshop_id);
        insert into file_revisions values ('f','program','HX-J-707-A-OP10-O07071.nc','main');
        """)
        yield demo, db, site


def test_telemetry_follows_task_without_writing(bench):
    demo, db, site = bench
    cycle = production(site.name, 34, linked=True)
    assert cycle["state"] == "running"
    first = demo.frame(site, 1, cycle)
    assert first["state"] == "idle" and first["rpm"] == 0 and first["counter"] == 17
    db.execute("update batches set first_article='accepted'")
    assert demo.frame(site, 1, cycle) == first  # snapshot is shared only within the tick
    run = demo.frame(site, 2, cycle)
    assert run["state"] == "running" and run["program"] == "O07071" and run["tool"] == "T05"
    db.execute("update tasks set state='blocked',done=3")
    alarm = demo.frame(site, 3, cycle)
    assert alarm["state"] == "alarm" and alarm["rpm"] == alarm["feedMmMin"] == 0
    assert alarm["counter"] == 19
    db.execute("update tasks set state='running'")
    assert demo.frame(site, 4, cycle)["state"] == "running"
    db.execute("update batches set technical_hold='review'")
    assert demo.frame(site, 5, cycle)["state"] == "alarm"
    db.execute("update tasks set state='completed'")
    idle = demo.frame(site, 6, cycle)
    assert idle["state"] == "idle" and "program" not in idle and idle["counter"] == 19
    assert db.execute("select done from tasks").fetchone() == (3,)


@pytest.mark.parametrize("next_task", [False, True])
def test_demo_counter_keeps_final_report_once(bench, next_task):
    demo, db, site = bench
    cycle = production(site.name, 34, linked=True)
    db.execute("update batches set first_article='accepted'")
    assert demo.frame(site, 1, cycle)["counter"] == 17
    db.execute("update tasks set done=3")
    assert demo.frame(site, 2, cycle)["counter"] == 19
    # Reporting the balance completes the operation in the same transaction.
    db.execute("update tasks set done=4,state='completed'")
    if next_task:
        db.execute("insert into tasks values ('next','running','s',0,'b',0,'main')")
    for tick in (3, 3, 4):
        frame = demo.frame(site, tick, cycle)
        assert frame["counter"] == 20
        assert frame["state"] == ("running" if next_task else "idle")
    if next_task:
        db.execute("update tasks set done=1 where id='next'")
        assert demo.frame(site, 5, cycle)["counter"] == 21


def test_demo_counter_ignores_reassignment(bench):
    demo, db, site = bench
    assert demo.frame(site, 1, {})["counter"] == 17
    db.execute("update tasks set state='completed',station_id='other',done=4")
    assert demo.frame(site, 2, {})["counter"] == 17


@pytest.mark.parametrize("latest", [{"state": "offline"}, {"counter": 0}])
def test_demo_restart_uses_previous_counter_for_same_binding(bench, latest):
    demo, db, site = bench
    db.execute("update machine_channels set last_sample=?", (json.dumps(dict(latest, mapping=site.mapping)),))
    for tick, (channel, mapping, value) in enumerate(
        [
            ("c", site.mapping, 13),
            ("c", site.mapping, 17),
            ("other", site.mapping, 35),
            ("c", "sim-previous", 66),
            ("c", site.mapping, 0),
        ]
    ):
        db.execute(
            "insert into machine_samples values (?,?,?)",
            (channel, tick, json.dumps(dict(mapping=mapping, counter=value))),
        )
    assert demo.frame(site, 1, {})["counter"] == 17
    db.execute("delete from machine_samples")
    db.execute("update tasks set state='completed',done=4")
    assert demo.frame(site, 2, {})["counter"] == 20
    assert demo.frame(site, 3, {})["counter"] == 20


def test_demo_busy_snapshot_is_not_replayed(bench, monkeypatch):
    demo, db, site = bench
    assert demo.frame(site, 1, {})["counter"] == 17

    def busy(*args, **kwargs):
        raise sqlite3.OperationalError("database is locked")

    with monkeypatch.context() as patch:
        patch.setattr(sqlite3, "connect", busy)
        assert demo.frame(site, 2, {}) == {"state": "offline"}
    db.execute("update tasks set state='completed',done=4")
    frame = demo.frame(site, 3, {})
    assert frame["state"] == "idle" and frame["counter"] == 20


def test_demonstration_cannot_cross_bindings(bench):
    demo, db, site = bench
    off = {"state": "offline"}
    for fields in ({"simulated": False}, {"station": "new"}, {"factory": "other"}, {"asset": "new"}):
        assert demo.frame(site.model_copy(update=fields), 1, {}) == off
    db.execute("update file_revisions set name='customer-private-name.nc'")
    assert "program" not in demo.frame(site, 2, {"program": "O9999"})
    db.execute("insert into tasks select * from tasks")
    assert demo.frame(site, 3, {}) == off
    db.execute("delete from tasks")
    db.execute("delete from business_changes")
    assert demo.frame(site, 4, {}) == off


def test_standard_lab_and_guard_still_work(bench):
    demo, db, site = bench
    rt = SimpleNamespace(epoch=0, current=lambda *_: None)
    assert signal(site, rt, 1000)["state"] == "alarm"
    assert signal(site, rt, 1000, demo)["state"] == "idle"
    rt.current = lambda *_: dict(started=1000, scenario="offline", id="x")
    assert signal(site, rt, 1000, demo) == {"state": "offline"}
    db.execute("update batches set first_article='accepted'")
    templates = defaults()["templates"]
    detector = Detector()
    for t in range(1, 541):
        row = demo.frame(site, 2, production(site.name, t, linked=True))
        assert not detector.observe(row, t * 1000, "", templates)
    events = [
        detector.observe(
            dict(row, state="running", mode="auto", loadPct=92, feedMmMin=100, rpm=800, block="N0040"),
            t * 1000,
            "",
            templates,
        )
        for t in range(541, 550)
    ]
    assert any(event and event["kind"] == "overload" for event in events)
