"""Training UI cannot read business records, change its session or enable a live adapter."""

import json
import secrets
import sqlite3
from contextlib import closing
from datetime import datetime
from pathlib import Path

from pydantic import SecretStr
from test_factory import ADMIN, BASE, SECRET, SHOP, STATION, checked, http, me, setup, write

from examples.experience.factory import Factory
from minimom.app import create_app
from minimom.config import Settings
from minimom.experience import APPLICATION_ID, PROFILES, SITE


async def test_different_ui_database_and_cookie(tmp_path: Path):
    web = tmp_path / "ui"
    (web / "assets").mkdir(parents=True)
    (web / "index.html").write_text('<head><meta name="minimom-client" content="api"></head>')
    lab = tmp_path / "lab"
    trainer = lab / "experience.sqlite3"
    db = tmp_path / "business.sqlite3"

    def settings(path, **kwargs):
        return Settings(database_url=SecretStr("sqlite+aiosqlite:///" + str(path)), **kwargs)

    training = create_app(settings(trainer))
    async with training.router.lifespan_context(training):
        await training.state.database.migrate()
        async with http(training) as c:
            await setup(c)
            await write(c, "station.save", **{**STATION, "code": "SAMPLE"})
    profiles = lab / "profiles.json"
    profiles.write_text(json.dumps(dict.fromkeys(PROFILES, SECRET)))
    profiles.chmod(0o600)
    config = dict(serve_ui=True, ui_build=web, experience_directory=lab)
    parent = settings(db, **config)
    assert not hasattr(create_app(parent).state, "experience_app")
    with closing(sqlite3.connect(trainer)) as con:
        con.execute(f"PRAGMA application_id={APPLICATION_ID}")
    assert not hasattr(create_app(settings(trainer, **config)).state, "experience_app")
    app = create_app(parent)
    async with app.router.lifespan_context(app):
        await app.state.database.migrate()
        child = app.state.experience_app
        assert not child.state.mdc and child.state.settings.ai_mode == "off"
        async with http(app) as c:
            assert 'content="available"' in (await c.get("/")).text
            assert 'content="active"' in (await c.get(SITE + "/")).text
            await setup(c)
            await write(c, "station.save", **STATION)
            c.headers.pop("X-MiniMOM-Scope", None)
            await checked(c.get(SITE + BASE + "/me"), 401)
            url = "/account/experience"
            await checked(c.post(BASE + url, json={"profile": "admin"}), 404)
            await checked(c.post(SITE + BASE + url, json={"profile": "unknown"}), 401)
            await checked(c.post(SITE + BASE + url, json={"profile": "admin"}), 204)
            assert parent.cookie != child.state.settings.cookie
            assert c.cookies.get(parent.cookie) and c.cookies.get(child.state.settings.cookie)
            identity = await checked(c.get(SITE + BASE + "/me"))
            labdata = await checked(
                c.get(SITE + SHOP + "/workspace", headers={"X-MiniMOM-Scope": identity["scopeRevision"]})
            )
            assert [st["code"] for st in labdata["stations"]] == ["SAMPLE"]
            await checked(c.delete(SITE + BASE + "/session"), 204)
            assert not c.cookies.get(child.state.settings.cookie)
            await checked(c.get(SITE + BASE + "/me"), 401)
            assert (await me(c))["id"] != identity["id"]
            assert [st["code"] for st in (await checked(c.get(SHOP + "/workspace")))["stations"]] == [
                STATION["code"]
            ]
            c.headers.pop("X-MiniMOM-Scope", None)
            await checked(c.post(SITE + BASE + "/account/login", json=ADMIN), 204)


async def test_example_generation_spanning_midnight(tmp_path, monkeypatch):
    """A new offline factory keeps its initial business day even during a scope read."""

    class Clock(datetime):
        day = 25

        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 12, cls.day, tzinfo=tz)

    monkeypatch.setattr("minimom.identity.service.datetime", Clock)
    db = tmp_path / "seed.sqlite3"
    app = create_app(Settings(database_url=SecretStr("sqlite+aiosqlite:///" + str(db))))
    async with app.router.lifespan_context(app):
        await app.state.database.migrate()
        profiles = {name: secrets.token_urlsafe(24) for name in PROFILES}
        async with Factory(app, profiles, {}) as demo:
            await demo.directory()
            identity = await demo.identify("plan")
            assert identity["workshop"]["businessDate"] == demo.day(0) == "2026-12-25"
            Clock.day = 26
            rev = await demo.clients["plan"].get(SHOP + "/revision")
            assert rev.status_code == 200, rev.text
            assert (await demo.identify("plan"))["workshop"]["businessDate"] == demo.day(0)
            # Commands re-read the actor after taking the workshop lock.
            assert await demo.write("admin", "area.save", code="A03", name="夜班测试区")
        assert app.state.sample_date is None
