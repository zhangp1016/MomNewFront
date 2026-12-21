"""Optional local capacity gate: pytest -s tests/release_capacity.py. Uses pytest's isolated site only."""

import asyncio
import os
import socket
from contextlib import AsyncExitStack
from math import ceil
from pathlib import Path
from time import perf_counter
from uuid import uuid4

import uvicorn
from sqlalchemy import insert, select
from test_factory import BASE, SECRET, SHOP, STAFF, checked, http, me, write
from test_factory import site as _site
from test_release import operations

from minimom.app import create_app
from minimom.factory.tables import Batch, Line, Order, Task

BROWSER_SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "check-capacity.mjs"
site = _site
INDEX = SHOP + "/workspace?catalog=compact&operations=index"


async def fill(app, size):
    # Copy the actual persisted three-step fixture, never a customer database.
    async with app.state.database.sessions() as db, db.begin():
        tables = (Order, Line, Batch, Task)
        templates = {m: (await db.execute(select(m.__table__))).mappings().all() for m in tables}
        assert [len(rows) for rows in templates.values()] == [1, 1, 1, 3]
        rows = {m: [] for m in tables}
        for i in range(1, size):
            o, line_id, b = (uuid4().hex for _ in range(3))
            rows[Order].append(
                {**templates[Order][0], "id": o, "number": f"SO-TEST-{i:04}", "note": f"说明 {i}"}
            )
            rows[Line].append({**templates[Line][0], "id": line_id, "order_id": o})
            rows[Batch].append(
                {**templates[Batch][0], "id": b, "line_id": line_id, "number": f"BAT-TEST-{i:04}"}
            )
            rows[Task].extend({**t, "id": uuid4().hex, "batch_id": b} for t in templates[Task])
        for m, payload in rows.items():
            await db.execute(insert(m.__table__), payload)


async def test_ten_readers(site):
    app, admin = site
    await operations(admin)
    # Use the factory overview on sign-in rather than starting ten 3D canvases.
    await write(admin, "area.save", code="A02", name="精整车间")
    async with AsyncExitStack() as stack:
        clients = []
        for i in range(10):
            user = {
                **STAFF,
                "code": f"CP{i}",
                "name": f"计划{i}",
                "login": f"planner{i}",
                "roles": ["planner", "operator", "quality"],
                "stationIds": None,
            }
            await write(admin, "person.save", **user)
            c = await stack.enter_async_context(http(app))
            await checked(
                c.post(
                    BASE + "/account/login",
                    json={"workshop": "main", "login": user["login"], "password": SECRET},
                ),
                204,
            )
            await me(c)
            clients.append(c)
        await fill(app, 1000)
        timings = {"index": [], "details": [], "wallboard": []}
        wave = asyncio.Barrier(len(clients))

        async def read(c, i):
            start = perf_counter()
            res = await c.get(INDEX)
            timings["index"].append(perf_counter() - start)
            assert res.status_code == 200, res.text[:300]
            # A client parsing 3 MB on the ASGI event loop would block the other
            # nine requests. Separate the two server waves from client-side decoding.
            await wave.wait()
            data = res.json()
            assert len(data["orders"]) == 1000 and len(data["tasks"]) == 3000
            ids = [o["id"] for o in data["orders"][i * 36 : i * 36 + 36]]
            if not i:
                print("Index bytes", len(res.content), "wire", res.headers.get("content-length"))
            await wave.wait()
            start = perf_counter()
            page = await checked(
                c.post(SHOP + "/operations/page", json={"revision": data["revision"], "orderIds": ids})
            )
            timings["details"].append(perf_counter() - start)
            assert len(page["tasks"]) == 108 and {o["id"] for o in page["orders"]} == set(ids)
            await wave.wait()
            start = perf_counter()
            screen = await c.get(SHOP + "/wallboard")
            timings["wallboard"].append(perf_counter() - start)
            assert screen.status_code == 200
            projection = screen.json()
            assert projection["delivery"]["open"] == 1000
            assert sum(sum(s["counts"].values()) for s in projection["stations"]) == 3000
            if not i:
                print("Wallboard bytes", len(screen.content), "wire", screen.headers.get("content-length"))

        for n in range(2):
            await asyncio.gather(*(read(c, i + n * 10) for i, c in enumerate(clients)))
        p95 = {k: round(sorted(values)[ceil(len(values) * 0.95) - 1], 3) for k, values in timings.items()}
        print("10 independent sessions, 1000 orders, 3000 steps, ASGI seconds, p95", p95)
        assert max(p95.values()) < 2.0
    if os.getenv("MINIMOM_BROWSER_CAPACITY") == "1":
        await browser_check(app)


async def browser_check(app):
    """Expose only pytest's disposable factory to the child Chromium sessions."""
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        base = f"http://127.0.0.1:{port}"
        cfg = app.state.settings.model_copy(
            update={
                "public_origin": base,
                "serve_ui": True,
                "experience_directory": None,
                "backup_directory": None,
                "mdc_directory": None,
                "ai_mode": "off",
            }
        )
        server = uvicorn.Server(uvicorn.Config(create_app(cfg), log_level="error"))
        process = asyncio.create_task(server.serve(sockets=[sock]))
        try:
            async with asyncio.timeout(15):
                while not server.started:
                    assert not process.done()
                    await asyncio.sleep(0.05)
            client = await asyncio.create_subprocess_exec(
                "node", str(BROWSER_SCRIPT), base, stdin=asyncio.subprocess.PIPE
            )
            try:
                async with asyncio.timeout(120):
                    await client.communicate(SECRET.encode())
                assert client.returncode == 0
            finally:
                if client.returncode is None:
                    client.terminate()
                    await client.wait()
        finally:
            server.should_exit = True
            await process
