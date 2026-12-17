import asyncio
import os

import pytest
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr, ValidationError
from sqlalchemy import select, update
from sqlalchemy.engine import make_url

from minimom.app import create_app, create_preview
from minimom.config import Settings
from minimom.identity.service import issue_ticket
from minimom.identity.tables import Audit, LoginSession, LoginTicket, Membership, Person, Workshop

SIGN = "/api/v1/session"
ME = "/api/v1/me"
ORDERS = "/api/v1/workshops/floor/orders"


def local(tmp_path):
    return Settings(
        database_url=SecretStr(f"sqlite+aiosqlite:///{tmp_path / 'test.db'}"),
        public_origin="http://localhost:8100",
        environment="local",
        serve_ui=False,
    )


async def provision(db):
    async with db.transaction() as session:
        session.add(Workshop(id="floor", name="精加工", timezone="Asia/Shanghai"))
        session.add(Person(id="operator", name="联调账号"))
        await session.flush()
        member = Membership(person_id="operator", workshop_id="floor", grants=["orders.read"], station_ids=[])
        session.add(member)
        await session.flush()
        return await issue_ticket(session, member, 60, "test")


async def run_session_test(config):
    app = create_app(config)
    db = app.state.database
    uri = config.public_origin
    async with (
        app.router.lifespan_context(app),
        AsyncClient(transport=ASGITransport(app=app), base_url=uri, headers={"origin": uri}) as http,
    ):
        assert (await http.get("/health/live")).status_code == 200
        assert (await http.get("/health/ready")).status_code == 503
        await db.migrate()
        await db.migrate()
        assert (await http.get("/health/ready")).status_code == 200
        assert (await http.post(SIGN, json={})).status_code == 422
        assert (await http.get(ME)).headers["x-minimom-session"] == "ticket"
        ticket = await provision(db)
        results = await asyncio.gather(*(http.post(SIGN, json={"ticket": ticket}) for _ in range(2)))
        assert sorted(r.status_code for r in results) == [204, 401]
        cookie = next(r.headers["set-cookie"] for r in results if r.status_code == 204)
        assert "HttpOnly" in cookie and "SameSite=strict" in cookie
        assert ("Secure" in cookie) == config.secure
        token = http.cookies[config.cookie]
        async with db.sessions() as session:
            assert (await session.scalars(select(LoginTicket))).all() == []
            stored = (await session.scalars(select(LoginSession))).one()
            assert token != stored.digest and len(stored.digest) == 64
        me = (await http.get(ME)).json()
        assert me["id"] == "operator" and me["stationIds"] == []
        assert me["workshop"]["id"] == "floor" and me["grants"] == ["orders.read"]
        caps = (await http.get("/api/v1/capabilities")).json()
        assert caps["mode"] == "service" and not any(caps["reads"].values())
        # No adapter, no implicit sample or misleading empty order list.
        blocked = await http.get(ORDERS)
        assert blocked.status_code == 503 and blocked.json()["error"]["code"] == "module_not_connected"
        assert (await http.get(ORDERS + "/ord-26")).status_code == 403
        assert (await http.get(ORDERS.replace("floor", "ws-7"))).status_code == 403
        assert (await http.get("/openapi.json")).status_code == (404 if config.secure else 200)
    # A process restart must not replace the membership with a preview principal.
    app = create_app(config)
    db = app.state.database
    async with (
        app.router.lifespan_context(app),
        AsyncClient(
            transport=ASGITransport(app=app),
            base_url=uri,
            headers={"origin": uri},
            cookies={config.cookie: token},
        ) as http,
    ):
        assert (await http.get(ME)).status_code == 200
        async with db.transaction() as session:
            await session.execute(update(Membership).values(grants=[]))
        assert (await http.get(ORDERS)).status_code == 403
        async with db.transaction() as session:
            await session.execute(update(Person).values(active=False))
        assert (await http.get(ME)).status_code == 401
        assert (await http.delete(SIGN)).status_code == 204
        async with db.sessions() as session:
            assert not (await session.scalars(select(LoginSession))).all()
            actions = (await session.scalars(select(Audit.event))).all()
            assert sorted(actions) == [
                "session.closed",
                "session.created",
                "session.rejected",
                "ticket.issued",
            ]


async def test_sqlite_migration_concurrency_and_restart(tmp_path):
    await run_session_test(local(tmp_path))


@pytest.mark.skipif(
    not os.getenv("MINIMOM_TEST_POSTGRES_URL"), reason="provide a fresh, isolated PostgreSQL DB"
)
async def test_postgres_migration_concurrency_and_restart():
    raw = os.environ["MINIMOM_TEST_POSTGRES_URL"]
    url = make_url(raw)
    assert url.drivername == "postgresql+asyncpg" and (url.database or "").startswith("minimom_test_")
    assert not url.host or url.host in {"localhost", "127.0.0.1"}
    assert "host" not in url.query or str(url.query["host"]).startswith("/")
    config = Settings(
        environment="production",
        public_origin="https://mom.invalid",
        database_url=SecretStr(raw),
        serve_ui=False,
    )
    await run_session_test(config)


async def test_preview_cannot_use_configured_database(tmp_path, monkeypatch):
    monkeypatch.setenv("MINIMOM_ENVIRONMENT", "production")
    monkeypatch.setenv("MINIMOM_DATABASE_URL", f"sqlite+aiosqlite:///{tmp_path / 'service.db'}")
    app = create_preview()
    async with app.router.lifespan_context(app):
        assert app.state.database.engine.url.database == ":memory:"
        assert not (tmp_path / "service.db").exists()


@pytest.mark.parametrize(
    "origin", ["http://mom.example", "https://mom.example/path", "https://a@b", "https://*"]
)
def test_production_rejects_unsafe_origin(origin):
    with pytest.raises(ValidationError):
        Settings(
            environment="production",
            public_origin=origin,
            database_url=SecretStr("postgresql+asyncpg://localhost/minimom"),
        )


def test_production_needs_explicit_postgres(tmp_path):
    with pytest.raises(ValidationError):
        Settings(
            environment="production",
            public_origin="https://mom.invalid",
            database_url=local(tmp_path).database_url,
        )


async def test_one_live_adapter_can_be_enabled_without_fixtures_or_other_modules(tmp_path):
    seen = []

    class Orders:
        async def read(self, actor, query, db):
            seen.append((query.operation, actor.person_id, actor.workshop_id))
            # Empty data and an unregistered reader have separate responses.
            assert await db.get(Workshop, actor.workshop_id) is not None
            return {
                "workshopId": actor.workshop_id,
                "snapshotId": "empty",
                "asOf": "2026-12-17T00:00:00Z",
                "items": [],
                "total": 0,
                "nextCursor": None,
            }

    config = local(tmp_path)
    app = create_app(config, readers={"orders": Orders()})
    db = app.state.database
    async with (
        app.router.lifespan_context(app),
        AsyncClient(
            transport=ASGITransport(app=app),
            base_url=config.public_origin,
            headers={"Origin": config.public_origin},
        ) as http,
    ):
        await db.migrate()
        code = await provision(db)
        async with db.transaction() as session:
            await session.execute(update(Membership).values(grants=["orders.read", "stations.read"]))
        assert (await http.post(SIGN, json={"ticket": code})).status_code == 204
        assert (await http.get(ORDERS)).json()["items"] == []
        assert (await http.get(ORDERS + "/ord-26")).status_code == 403
        stations = await http.get("/api/v1/workshops/floor/stations")
        assert stations.status_code == 503 and stations.headers["x-minimom-module"] == "pending"
        assert seen == [("listOrders", "operator", "floor")]
