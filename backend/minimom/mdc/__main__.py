"""Local service entry points. Run with python -m minimom.mdc --help."""

import argparse
import asyncio
import json
import logging
import os
from pathlib import Path

from ..config import BACKEND, ROOT, Settings
from ..errors import Problem
from .profiles import registry
from .runtime import Runtime, prepare


async def execute(args):
    # Readers may run on a separate host without any database configuration.
    production = (ROOT / "pilot-release.json").is_file() or os.environ.get(
        "MINIMOM_ENVIRONMENT"
    ) == "production"
    if production and args.action in {"simulate", "agent-config", "init"}:
        raise SystemExit("生产环境没有模拟车间。")
    directory = args.directory.resolve()
    if args.action == "agent-config":
        from .commission import ensure_agent

        created = await asyncio.to_thread(ensure_agent, directory)
        print("已生成模拟 Agent 配置" if created else "已核对并保留现有模拟 Agent 配置")
        return
    if args.action == "init":
        from .commission import commission

        created = await commission(Settings(), directory, args.factory, args.operator)
        print("模拟车间已创建" if created else "已核对现有模拟车间")
        return
    sources = registry(directory, partial=args.action in ("collect", "status"))
    if production and any(source.simulated for source in sources.values()):
        raise SystemExit("生产采集不接受模拟设备，请核对采集配置。")
    if args.action == "check":
        from .collector import test_input

        sites = [s for s in sources.values() if not args.name or s.name == args.name]
        if not sites:
            raise SystemExit("未找到需要核对的机床配置。")
        rows = [
            {
                "name": s.name,
                "station": s.station,
                "asset": s.asset,
                "channel": s.channel,
                "mapping": s.mapping,
                "simulated": s.simulated,
                "protocol": s.protocol,
                "samples": [],
            }
            for s in sites
        ]
        checks = await asyncio.gather(
            *(test_input(site, row["samples"]) for site, row in zip(sites, rows, strict=True))
        )
        for site, (ok, detail) in zip(sites, checks, strict=True):
            print(site.name, site.protocol, "读取正常" if ok else "未通过", detail)
        if args.report:
            for row, (ok, detail) in zip(rows, checks, strict=True):
                row.update(reachable=ok, detail=detail)
            with args.report.open("x", encoding="utf-8") as target:
                json.dump({"readOnly": True, "sources": rows}, target, ensure_ascii=False, indent=2)
            print("已保存只读点表，未修改通道，仍需对照现场面板。")
        if not all(ok for ok, _ in checks):
            raise SystemExit(1)
        return
    prepare(directory)
    if args.action == "status":
        runtime = Runtime(directory)
        try:
            for channel, site in sources.items():
                info = runtime.summary(channel)
                print(
                    site.name,
                    site.protocol,
                    {
                        k: info.get(k)
                        for k in (
                            "connected",
                            "sourceState",
                            "lastSource",
                            "sent",
                            "duplicates",
                            "quarantined",
                            "pending",
                            "reconnects",
                            "inputError",
                            "outputError",
                            "docker",
                        )
                    },
                )
        finally:
            runtime.close()
    elif args.action == "simulate":
        from .simulator import run

        await run(sources, directory, args.shdr_port)
    else:
        from .collector import run

        await run(sources, directory, args.origin)


def main():
    os.umask(0o077)
    cli = argparse.ArgumentParser(description="MiniMOM 独立协议模拟及只读采集")
    cli.add_argument("action", choices=["init", "agent-config", "simulate", "collect", "status", "check"])
    cli.add_argument("--report", type=Path, help="check 生成两次连续读取的点表 JSON，仅新文件")
    cli.add_argument("--name", help="check 只核对指定机床，不写入工作台")
    cli.add_argument("--directory", type=Path, default=BACKEND / ".local" / "mdc")
    cli.add_argument("--factory", default="main")
    cli.add_argument("--operator", default="admin", help="本地初始化使用的现有管理员登录名")
    cli.add_argument("--origin", default="http://localhost:8100")
    cli.add_argument("--shdr-port", type=int, default=7872, help="模拟器本机 SHDR 监听端口")
    args = cli.parse_args()
    if args.action != "check" and (args.report or args.name):
        cli.error("--report 和 --name 仅用于 check")
    logging.basicConfig(level=logging.WARNING)
    logging.getLogger("asyncua").setLevel(logging.ERROR)
    try:
        asyncio.run(execute(args))
    except Problem as exc:
        raise SystemExit(f"未完成 · {exc.code}") from None
    except (OSError, ValueError, KeyError):
        raise SystemExit("无法加载采集配置或打开本地文件。请确认运行目录、点位和授权文件。") from None
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
