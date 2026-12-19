"""A training snapshot can be commissioned without turning the main site into a demo login."""

import json
import sqlite3
from contextlib import closing
from pathlib import Path

import pytest
from test_decisions import verify_factory_review, verify_meeting
from test_factory import ADMIN, BASE, checked, http, me, setup, workspace

from examples.experience.install import install
from examples.experience.promote import local_settings, stage
from minimom.app import create_app
from minimom.errors import Problem
from minimom.experience import APPLICATION_ID
from minimom.mdc.commission import commission, ensure_agent
from minimom.mdc.lab import TRAINING
from minimom.mdc.profiles import registry, virtual_source


@pytest.mark.parametrize("name", ["SIM-02", "VMC-02"])
def test_agent_restart_preserves_the_installed_controller_and_ports(tmp_path, name):
    source = virtual_source(name, factory="main", channel="ch", asset="asset", station="station")
    (tmp_path / "sources.json").write_text(json.dumps([source.model_dump()]))
    assert ensure_agent(tmp_path)
    directory = tmp_path / "mtconnect"
    cfg = directory / "agent.cfg"
    devices = directory / "Devices.xml"
    assert f'name="{name}"' in devices.read_text()
    custom = cfg.read_text().replace("Port = 7872", "Port = 17872")
    cfg.write_text(custom)
    assert not ensure_agent(tmp_path)
    assert cfg.read_text() == custom
    # Never replace a previously installed, conflicting machine or mix the two agents.
    devices.write_text(devices.read_text().replace(name, "ANOTHER"))
    with pytest.raises(Problem) as conflict:
        ensure_agent(tmp_path)
    assert conflict.value.code == "simulation_config_conflict"
    assert "ANOTHER" in devices.read_text() and cfg.read_text() == custom


def rows(file, query):
    with closing(sqlite3.connect(file.resolve().as_uri() + "?mode=ro", uri=True)) as con:
        return con.execute(query).fetchall()


async def test_staged_main_site_preserves_training_content_and_separates_secrets(tmp_path: Path):
    original, lab, output = tmp_path / "original.db", tmp_path / "training", tmp_path / "copy"
    app = create_app(local_settings(original))
    async with app.router.lifespan_context(app):
        await app.state.database.migrate()
        async with http(app) as admin:
            await setup(admin)

    await install(lab)
    training = lab / "experience.sqlite3"
    with pytest.raises(ValueError, match="different"):
        await stage(original, original, output)
    with pytest.raises(ValueError, match="original main"):
        await stage(training, original, tmp_path / "wrong")
    await stage(original, training, output)
    with pytest.raises(FileExistsError):
        await stage(original, training, output)
    main, mdc = output / "minimom.sqlite3", output / "mdc"
    assert rows(training, "PRAGMA application_id") == [(APPLICATION_ID,)]
    assert rows(main, "PRAGMA application_id") == [(0,)]
    assert rows(training, "select count(*) from machine_channels") == [(0,)]
    assert rows(original, "select count(*) from sales_orders") == [(0,)]
    assert rows(main, "select count(*) from login_sessions") == [(0,)]
    assert rows(main, "select count(*) from login_tickets") == [(0,)]
    assert not (output / "profiles.json").exists()
    for table in ("file_revisions", "sales_orders", "order_drafts", "tasks", "assets", "production_records"):
        query = f"select * from {table} order by rowid"
        assert rows(main, query) == rows(training, query)
    hashes = "select password_hash from accounts"
    assert set(rows(main, hashes)).isdisjoint(rows(training, hashes))
    assert rows(main, hashes + " where login='admin'") == rows(original, hashes)

    sources = registry(mdc)
    assert len(sources) == 5 and {s.name for s in sources.values()} == TRAINING.keys()
    assert {s.name for s in sources.values() if s.simulated_lathe} == {"TC-01", "TC-02"}
    assert {s.device for s in sources.values() if s.protocol == "mtconnect"} == {"VMC-02"}
    assert (mdc / "credentials.json").stat().st_mode & 0o077 == 0
    for file in ["Devices.xml", "agent.cfg"]:
        content = (mdc / "mtconnect" / file).read_text()
        assert "VMC-02" in content and "SIM-02" not in content
    programs = {
        n[0].split("-")[-1].removesuffix(".nc") for n in rows(main, "select name from file_revisions")
    }
    assert all(t.cycle.program in programs for t in TRAINING.values())
    installed = rows(
        main,
        """select s.code,a.code,c.id,c.station_id,c.asset_id
        from machine_channels c join stations s on c.active_station=s.id and s.area_id=c.area_id
        join assets a on a.id=c.asset_id and a.station_id=s.id""",
    )
    assert len(installed) == 5
    for code, eq, channel, sid, aid in installed:
        src = sources[channel]
        assert eq == "EQ-" + code
        assert (src.name, src.station, src.asset, src.simulated) == (code, sid, aid, True)
    plans = rows(
        main,
        """select plan from layout_revisions l where revision=(
        select max(revision) from layout_revisions where area_id=l.area_id)""",
    )
    assert len(plans) == 2
    models = dict(rows(main, "select id,kind from scene_models where active and builtin"))
    for (raw,) in plans:
        plan = json.loads(raw)
        assert (
            sorted(models[f["modelId"]] for f in plan["fixtures"])
            == ["bench"] * 4 + ["cart"] * 2 + ["rack"] * 4
        )

    settings = local_settings(main).model_copy(update={"mdc_directory": mdc})
    assert not await commission(settings, mdc, "main", "admin")
    service = create_app(settings)
    async with service.router.lifespan_context(service):
        async with http(service) as client:
            await checked(client.post(BASE + "/account/login", json=ADMIN), 204)
            await me(client)
            state = await workspace(client)
            assert len(state["areas"]) == 2 and len(state["stations"]) == 7
            assert len(state["orders"]) == 20 and len(state["cancelledOrders"]) == 1
            verify_meeting(state)
            await verify_factory_review(service, client, state)
            assert len(state["channels"]) == 5
            assert all(c["adapter"]["simulated"] for c in state["channels"])
