"""Run one disposable, localhost-only MiniMOM exercise with the ordinary API and UI.

From backend, run .venv/bin/python -m examples.lathe_lab after npm run build:api.
No command-line destination, persistent factory, real machine or external AI service.
"""

import asyncio
import socket
import threading
import time
from getpass import getpass
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

import httpx
import uvicorn
from pydantic import SecretStr

from minimom.app import create_app
from minimom.config import API, ROOT, Settings
from minimom.gateway import publish

from .lathe_stream import records


async def commission(settings, password):
    # Bootstrap before listening, through the same authenticated commands as the workbench.
    app = create_app(settings)
    shop = API + "/workshops/main"
    origin = settings.public_origin
    async with app.router.lifespan_context(app):
        await app.state.database.migrate()
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url=origin, headers={"Origin": origin}
        ) as client:
            setup = dict(workshop="main", login="admin", password=password, name="模拟车间", manager="联调员")
            (await client.post(API + "/account/setup", json=setup)).raise_for_status()
            scope = (await client.get(API + "/me")).raise_for_status().json()["scopeRevision"]
            client.headers["X-MiniMOM-Scope"] = scope

            async def command(kind, **fields):
                revision = (await client.get(shop + "/workspace")).raise_for_status().json()["revision"]
                payload = dict(revision=revision, nonce=uuid4().hex, command=dict(kind=kind, **fields))
                return (await client.post(shop + "/commands", json=payload)).raise_for_status().json()

            station = await command(
                "station.save", code="CNC-03", name="模拟数控车床", type="lathe", x=-6, z=0, angle=15
            )
            spec = await command(
                "resource.save", code="SIM", name="数控车床", type="machine", unit="台", stationType="lathe"
            )
            asset = await command(
                "asset.save",
                resourceId=spec["id"],
                code="SIM-EQ-03",
                source="模拟",
                location="A",
                stationId=station["id"],
            )
            channel = await command(
                "device.open",
                stationId=station["id"],
                assetId=asset["id"],
                source="本机模拟采集",
                serial="SIM-EQ-03",
                controller="合成信号",
                staleSeconds=5,
            )
            return origin, channel["id"], channel["observationKey"]


def exercise(site, listener):
    password = getpass("为本次测试设置临时密码（10–128 个字符，请勿使用正式密码）")
    if not 10 <= len(password) <= 128 or not password.strip():
        raise SystemExit("临时密码须为 10–128 个字符。")
    destination = asyncio.run(commission(site, password))
    server = uvicorn.Server(uvicorn.Config(create_app(site), log_level="warning", proxy_headers=False))
    thread = threading.Thread(target=server.run, kwargs={"sockets": [listener]})
    thread.start()
    try:
        for _ in range(200):
            if server.started or not thread.is_alive():
                break
            time.sleep(0.05)
        if not server.started:
            raise SystemExit("本机测试服务启动失败。")
        print(f"临时模拟车间 {site.public_origin}/  账号 admin，使用刚设置的临时密码。")
        input("打开 CNC-03 的设备全景监控，回到终端按 Enter 开始，Ctrl+C 退出。")
        count = 0
        milestones = {
            0: "待机",
            5: "进入自动循环",
            21: "换刀，主轴归零",
            28: "缺少负载读数",
            38: "计件增加",
            53: "模拟疑似崩刃",
            55: "反馈仍在运动",
            57: "反馈已停止",
            62: "明确离线",
            66: "状态未知",
            70: "暂停上报 8 秒，观察采集过期",
            78: "恢复上报",
        }
        with httpx.Client(timeout=5, trust_env=False, follow_redirects=False) as client:
            for row in records():
                receipt = publish(client, destination, [row])
                if not count:
                    first = row["seq"]
                count += receipt["accepted"]
                offset = row["seq"] - first
                if offset in milestones:
                    print(f"{offset:>2} 秒 · {milestones[offset]}")
        print(f"已接收 {count} 条。请查看运行效率和加工监护。停止上报后会显示采集过期。")
        input("检查结束后按 Enter 关闭测试车间并清除本次临时数据。")
    finally:
        server.should_exit = True
        thread.join()


def main():
    if not (ROOT / "dist-api/index.html").is_file():
        raise SystemExit("请先在仓库根目录运行 npm run build:api。")
    with TemporaryDirectory(prefix="minimom-lab-") as folder, socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        site = Settings(
            environment="local",
            public_origin=f"http://127.0.0.1:{listener.getsockname()[1]}",
            database_url=SecretStr(f"sqlite+aiosqlite:///{Path(folder) / 'lab.db'}"),
            serve_ui=True,
            ui_build=ROOT / "dist-api",
            ai_mode="off",
            ai_allow_external=False,
            ai_key=SecretStr(""),
            ai_url="",
            ai_model="",
        )
        exercise(site, listener)


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, EOFError):
        print("本机联调已退出。")
