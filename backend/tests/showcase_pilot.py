"""Optional acceptance test for both Xingqiao samples, from empty, private SQLite files.

Run "python -m pytest -q tests/showcase_pilot.py" from backend. No existing
factory, password, channel, background server or network connection is needed.
"""

import asyncio
import json
import secrets
import sqlite3
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from pydantic import SecretStr
from sqlalchemy import text

from examples.experience.expand import expand
from examples.experience.install import build, install
from examples.experience.kit import open_kit
from examples.experience.promote import configure, equip, isolate_accounts, local_settings
from examples.showcase.baseline import MARK, receipt, refine
from examples.showcase.install import CHECKS, COUNTS, populate, verify
from examples.showcase.orders import Scenarios
from examples.showcase.practice import build_sample, original_week, prepare_template
from minimom import practice
from minimom.app import create_app
from minimom.config import Settings
from minimom.db import Database
from minimom.experience import APPLICATION_ID, PROFILES
from minimom.factory.accounts import encode
from minimom.snapshot import snapshot


def as_experience(path):
    with closing(sqlite3.connect(path)) as db:
        db.execute(f"PRAGMA application_id={APPLICATION_ID}")


async def prepare(sandbox):
    trial = sandbox / "trial.sqlite3"
    large = sandbox / "expanded.sqlite3"
    lab = sandbox / "mdc"
    with original_week():
        source, _ = await build(
            sandbox / "seed.sqlite3", {login: secrets.token_urlsafe(25) for login in PROFILES}, open_kit()
        )
        for dest in (trial, large):
            await asyncio.to_thread(snapshot, source, dest)
            as_experience(dest)
        expanded = Database(local_settings(large))
        try:
            async with expanded.transaction() as db:
                await db.execute(text("BEGIN IMMEDIATE"))
                admin = await encode(SecretStr(secrets.token_urlsafe(25)))
                await isolate_accounts(db, ("管理员", admin, 0, 0))
                sources, keys = await equip(db)
            configure(lab, sources, keys)
        finally:
            await expanded.close()
        assert await expand(large, lab)
    return trial, large, source.head


async def factory_run(path, large):
    # The expanded starter intentionally has no site-specific geometry or resources.
    # Exercise normal domain writes here and leave the installer revision guard intact.
    app = Database(local_settings(path))
    try:
        async with app.transaction() as db:
            await db.execute(text("BEGIN IMMEDIATE"))
            scene = Scenarios(db, large)
            await scene.setup()
            await scene.catalogue()
            await scene.schedule()
            await refine(scene)
            await receipt(scene, 0)
            for label, sql in CHECKS.items():
                assert await db.scalar(text(sql)) == 0, label
            for table, choices in COUNTS.items():
                expected = choices[0 if large else 1]
                if large:
                    expected = {"assets": 56, "resource_specs": 49, "file_revisions": 308}.get(
                        table, expected
                    )
                assert await db.scalar(text(f"select count(*) from {table}")) == expected, table
            assert await db.scalar(text("select count(*) from login_sessions")) == 0
            assert (
                await db.scalar(
                    text("select count(*) from business_changes where action=:marker"), {"marker": MARK}
                )
                == 1
            )
    finally:
        await app.close()
    assert await populate(path, large) == {"status": "already installed"}


def outcomes(path):
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        assert db.execute("pragma integrity_check").fetchone() == ("ok",)
        assert not db.execute("pragma foreign_key_check").fetchall()
        # Rework suffixes are local revision numbers. Compare the purpose and all quantities.
        orders = db.execute(
            """select o.number,p.code,l.quantity,
                      case when b.number like 'RW-%' then 'RW' else b.number end,
                      b.quantity,b.shipped,b.released,b.frozen,
                      b.first_article,t.sequence,t.done,t.state,s.code
               from sales_orders o join order_lines l on l.order_id=o.id
               join products p on p.id=l.product_id left join batches b on b.line_id=l.id
               left join tasks t on t.batch_id=b.id left join stations s on s.id=t.station_id
               where o.number >= 'SO-1041' order by o.number,l.position,b.number,t.sequence"""
        ).fetchall()
        assert len({item[0] for item in orders}) == 24
        assert (
            "SO-1054",
            "Y-706",
            16,
            "MO-1054-01",
            16,
            0,
            0,
            0,
            "pending",
            0,
            1,
            "running",
            "VMC-02",
        ) in orders
        assert any(r[0] == "SO-1050" and r[6:8] == (16, 2) for r in orders)
        assert any(r[0] == "SO-1047" and r[3:5] == ("RW", 1) for r in orders)
        assert any(r[0] == "SO-1052" and r[5:7] == (10, 16) for r in orders)
        return orders


async def test_isolated_showcase():
    """Build both data sets, check references, and repeat the install without adding records."""
    with TemporaryDirectory(prefix="showcase-test-") as directory:
        trial, large, head = await prepare(Path(directory))
        await factory_run(trial, False)
        await factory_run(large, True)
        assert await asyncio.to_thread(verify, trial, head) == 231
        assert await asyncio.to_thread(verify, large, head) == 308
        assert outcomes(trial) == outcomes(large)


async def test_private_exercises(tmp_path, monkeypatch):
    """No live databases. Verify distinct sessions, restart, limits and failed template validation."""
    from test_factory import BASE, checked, http

    site = tmp_path / "shared"
    await install(site)
    ui = tmp_path / "ui"
    (ui / "assets").mkdir(parents=True)
    (ui / "index.html").write_text('<head><meta name="minimom-client" content="api"></head>')
    settings = Settings(
        database_url=SecretStr("sqlite+aiosqlite:///" + str(tmp_path / "parent.db")),
        serve_ui=True,
        ui_build=ui,
        experience_directory=site,
    )
    original = practice.digest(site / practice.DATA)
    day = await prepare_template(site)
    root = site / "practice"
    model = root / "template"
    endpoint = BASE + "/account/practice"
    action = "/experience" + endpoint
    app = create_app(settings)
    async with app.router.lifespan_context(app), http(app) as client:
        await app.state.database.migrate()
        await checked(client.post(endpoint, json={}), 404)
        await checked(client.post(action, json={"source": str(site)}), 422)
        await checked(client.post(action, json={}, headers={"Origin": "http://others.invalid"}), 403)
        assert not practice.sites(root)
        # Two presenters click “new” with only one slot left. Publish just one
        # complete copy and give the other request an actionable capacity error.
        monkeypatch.setattr(practice, "LIMIT", 1)
        results = await asyncio.gather(client.post(action, json={}), client.post(action, json={}))
        created, full = sorted(results, key=lambda response: response.status_code)
        assert created.status_code == 201
        assert full.status_code == 409 and full.json()["error"]["code"] == "practice_full"
        key = created.json()["practice"]
        assert practice.sites(root) == [root / key]
        assert practice.KEY.fullmatch(key)
        url = "/experience/p/" + key
        assert day in (await client.get(url + "/")).text
        await checked(client.post(url + endpoint, json={}), 404)
        await checked(client.get(url + BASE + "/me", headers={"Sec-Fetch-Site": "cross-site"}), 403)
        await checked(client.post(url + BASE + "/account/experience", json={"profile": "qa"}), 204)
        who = await checked(client.get(url + BASE + "/me"))
        await checked(client.get("/experience" + BASE + "/me"), 401)
        await checked(client.get(BASE + "/me"), 401)
        result = await checked(client.post(action, json={}), 409)
        assert result["error"]["code"] == "practice_full"
        cookies = client.cookies
    monkeypatch.setattr(practice, "LIMIT", 2)
    # The template is used only for creation. Existing sessions survive a broken copy and a restart.
    seal = model / practice.SEAL
    stamp = json.loads(seal.read_text())
    stamp[practice.DATA] = "bad"
    seal.write_text(json.dumps(stamp))
    reopened = create_app(settings)
    async with reopened.router.lifespan_context(reopened), http(reopened) as client:
        client.cookies.update(cookies)
        assert (await checked(client.get(url + BASE + "/me")))["id"] == who["id"]
        result = await checked(client.post(action, json={}), 503)
        assert result["error"]["code"] == "practice_unavailable"
        assert practice.sites(root) == [root / key]
        run = reopened.state.experience_app.state.practices[0]
        assert not run.state.mdc and run.state.settings.ai_mode == "off"
        assert run.state.settings.cookie_path == url + BASE
    assert original == practice.digest(site / practice.DATA)


async def browser_example(directory):
    """Prepare a brand new exercise site for the optional browser regression."""
    await build_sample(directory)
    outcomes(directory / "experience.sqlite3")
    await prepare_template(directory)


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=browser_example.__doc__)
    parser.add_argument("directory", type=Path)
    asyncio.run(browser_example(parser.parse_args().directory))
