"""Accelerated 24-hour sample volume test. Only an ephemeral database, no external endpoints."""

import asyncio
import json
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

import httpx
from pydantic import SecretStr
from sqlalchemy import update

from minimom.app import create_app
from minimom.config import API, Settings
from minimom.factory.observations import timestamp
from minimom.factory.tables import MachineChannel
from minimom.mdc.commission import commission
from minimom.mdc.profiles import registry
from minimom.mdc.runtime import millis
from minimom.mdc.signals import production


async def run(directory):
    path = directory / "day.db"
    lab = directory / "mdc"
    origin = "http://127.0.0.1:8189"
    settings = Settings(
        database_url=SecretStr(f"sqlite+aiosqlite:///{path}"),
        environment="local",
        public_origin=origin,
        ai_mode="off",
        ai_allow_external=False,
        ai_url="",
        ai_model="",
        ai_key=SecretStr(""),
        serve_ui=False,
    )
    app = create_app(settings)
    shop = API + "/workshops/main"
    async with app.router.lifespan_context(app):
        await app.state.database.migrate()
        transport = httpx.ASGITransport(app=app)
        async with (
            httpx.AsyncClient(transport=transport, base_url=origin, headers={"Origin": origin}) as admin,
            httpx.AsyncClient(transport=transport, base_url=origin, headers={"Origin": origin}) as gateway,
        ):
            (
                await admin.post(
                    API + "/account/setup",
                    json=dict(
                        workshop="main",
                        login="admin",
                        password=uuid4().hex,
                        name="隔离车间",
                        manager="验收员",
                    ),
                )
            ).raise_for_status()
            await commission(settings, lab, "main", "admin")
            sites = registry(lab)
            keys = json.loads((lab / "credentials.json").read_text())
            # Set only the creation time of this disposable fixture, never a real channel.
            start = (millis() // 1000 - 86399) * 1000
            async with app.state.database.transaction() as db:
                await db.execute(update(MachineChannel).values(created_at=start // 1000))
            begin = time.monotonic()
            accepted = 0
            for i in range(0, 86400, 120):
                for site in sites.values():
                    rows = [
                        dict(production(site.name, t), seq=t, capturedAt=timestamp(start + 1000 * t))
                        for t in range(i, i + 120)
                    ]
                    res = await gateway.post(
                        API + "/device-observations",
                        headers={"Authorization": "Bearer " + keys[site.channel]},
                        json={"channelId": site.channel, "samples": rows},
                    )
                    res.raise_for_status()
                    accepted += res.json()["accepted"]
                    if i == 0:
                        dup = (
                            (
                                await gateway.post(
                                    API + "/device-observations",
                                    headers={"Authorization": "Bearer " + keys[site.channel]},
                                    json={"channelId": site.channel, "samples": rows},
                                )
                            )
                            .raise_for_status()
                            .json()
                        )
                        assert dup["duplicates"] == 120
                if i % 14400 == 0:
                    print(f"{accepted} accepted", flush=True)
            assert accepted == 259200
            print(
                f"24 h simulated volume: {accepted}, 360 duplicates ignored, "
                f"{time.monotonic() - begin:.2f}s, {path.stat().st_size / 1024 / 1024:.2f} MiB"
            )
            for site in sites.values():
                begin = time.monotonic()
                res = await admin.get(
                    shop + "/device-statistics",
                    params=dict(stationId=site.station, channelId=site.channel, seconds=86400),
                )
                res.raise_for_status()
                stats = res.json()
                assert stats["samples"] > 82000 and not stats["limited"]
                assert stats["cycles"] > 900 and stats["parts"] == stats["cycles"] + 1
                print(
                    site.name,
                    {k: stats[k] for k in ("samples", "coverage", "parts", "cycles", "median")},
                    f"{time.monotonic() - begin:.3f}s",
                    flush=True,
                )
            work = (await admin.get(shop + "/workspace")).raise_for_status().json()
            assert len(work["tasks"]) == 3 and not any(t["done"] for t in work["tasks"])
            print("PASS: independent counters, no automatic production reports")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="minimom-day-") as tmp:
        asyncio.run(run(Path(tmp)))
