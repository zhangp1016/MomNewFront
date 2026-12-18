"""Provision the browser acceptance test under its own empty temporary directory."""

import asyncio
import json
import os
from pathlib import Path

import httpx

from minimom.app import create_app
from minimom.config import API, BACKEND, Settings
from minimom.mdc.commission import commission
from minimom.mdc.profiles import registry


def configure(directory, ports):
    ua1, ua3, mt, shdr = ports
    file = directory / "sources.json"
    sources = json.loads(file.read_text())
    for source in sources:
        for base, new in ((4851, ua1), (4853, ua3), (5062, mt)):
            source["endpoint"] = source["endpoint"].replace(f":{base}", f":{new}")
    file.write_text(json.dumps(sources, ensure_ascii=False))
    registry(directory)
    for name in ("agent.cfg", "Devices.xml"):
        data = (BACKEND / "examples" / "mtconnect" / name).read_text()
        (directory / name).write_text(data.replace("5062", str(mt)).replace("7872", str(shdr)))


def test_directory(settings):
    root = Path(os.environ["MDC_UI_TEMP"]).resolve(strict=True)
    if not (
        settings.environment == "local"
        and root.parent == (BACKEND / ".local").resolve()
        and root.name.startswith("browser-")
        and settings.database_url.get_secret_value() == f"sqlite+aiosqlite:///{root}/ui.db"
        and not (root / "mdc").exists()
    ):
        raise ValueError("Only a disposable local installation is accepted.")
    return root


async def main():
    settings = Settings()
    root = await asyncio.to_thread(test_directory, settings)
    app = create_app(settings)
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url=settings.public_origin,
            headers={"Origin": settings.public_origin},
        ) as client,
    ):
        response = await client.post(
            API + "/account/setup",
            json=dict(
                workshop="main",
                login="admin",
                password=os.environ["MDC_UI_ACCOUNT"],
                manager="管理员",
                name="协议验收工厂",
            ),
        )
        response.raise_for_status()
    directory = root / "mdc"
    await commission(settings, directory, "main", "admin")
    await asyncio.to_thread(configure, directory, [int(x) for x in os.environ["MDC_UI_PORTS"].split(",")])


if __name__ == "__main__":
    asyncio.run(main())
