"""Read-only operator checks. Only boolean results and counts may go into the run log."""

import asyncio
import hashlib
import json
import shutil
import ssl
import time
import tomllib
from urllib.parse import urlsplit

import httpx
from sqlalchemy import select

from .config import ROOT
from .db import Base
from .factory.tables import Account, AssistantService, Factory
from .identity.tables import Membership, Person, Workshop
from .release import inspect_database


def verify_release(root=ROOT):
    try:
        manifest = json.loads((root / "pilot-release.json").read_text())
        version = tomllib.loads((root / "backend/pyproject.toml").read_text())["project"]["version"]
        hashes = manifest["files"]
        required = {
            "backend/pyproject.toml",
            "backend/uv.lock",
            "backend/minimom/app.py",
            "dist-api/index.html",
        }
        if not isinstance(hashes, dict) or manifest["version"] != version or not required.issubset(hashes):
            return False
        for path, digest in hashes.items():
            file = root / path
            if file.resolve() != file or not file.is_relative_to(root) or not file.is_file():
                return False
            if hashlib.sha256(file.read_bytes()).hexdigest() != digest:
                return False
        for prefix in ("dist-api", "backend/minimom", "backend/migrations"):
            for entry in (root / prefix).rglob("*"):
                if entry.is_symlink():
                    return False
                if entry.is_file() and entry.relative_to(root).as_posix() not in hashes:
                    if prefix != "dist-api" and entry.parent.name == "__pycache__" and entry.suffix == ".pyc":
                        continue
                    return False
        index = (root / "dist-api/index.html").read_text()
        return 'name="minimom-client" content="api"' in index and f'content="{version}"' in index
    except (ValueError, TypeError, KeyError, OSError, RuntimeError):
        return False


async def preflight(db, *, fresh=False):
    settings = db.settings
    site = (
        {"内网 HTTP 试用（明文）": not settings.secure}
        if settings.environment == "lan_trial"
        else {"生产配置及 HTTPS 地址": settings.environment == "production" and settings.secure}
    )
    checks = {
        "独立生产包及前后端文件校验": await asyncio.to_thread(verify_release),
        **site,
        "使用包内工作台": settings.serve_ui and settings.ui_build.resolve() == ROOT / "dist-api",
        "关闭外发及预设模型": not settings.ai_allow_external and settings.ai_mode == "off",
        "未指定体验库和模拟配置": not settings.experience_directory and not settings.mdc_directory,
        "PostgreSQL": db.engine.dialect.name == "postgresql",
        "数据库迁移": await db.ready(),
    }
    if checks["数据库迁移"]:
        async with db.sessions() as session:
            if fresh:
                empty = True
                for table in Base.metadata.sorted_tables:
                    if await session.scalar(select(1).select_from(table).limit(1)):
                        empty = False
                        break
                checks["业务库完全为空"] = empty
            else:
                shops = set(await session.scalars(select(Factory.id)))
                rows = await session.execute(
                    select(Account.workshop_id, Account.roles)
                    .join(Membership, Membership.id == Account.membership_id)
                    .join(Workshop, Workshop.id == Membership.workshop_id)
                    .join(Person, Person.id == Membership.person_id)
                    .where(
                        Workshop.active, Membership.active, Person.active, Account.workshop_id == Workshop.id
                    )
                )
                admins = {wid for wid, roles in rows if "admin" in roles}
                checks["工厂已初始化且管理员启用"] = bool(shops) and shops <= admins
                checks["无待确认模型服务"] = not await session.scalar(
                    select(AssistantService.id).where(AssistantService.slot == "tested").limit(1)
                )
        checks["业务数据一致性"] = (await inspect_database(db))["ok"]
    return {"ok": all(checks.values()), "schema": db.head, "checks": checks}


def storage_health(directory, age, minimum):
    now = time.time()
    last = max(
        (
            item.stat().st_mtime
            for item in directory.glob("*.dump")
            if not item.is_symlink() and item.is_file() and item.stat().st_size > 0
        ),
        default=None,
    )
    hours = (now - last) / 3600 if last else None
    disk = shutil.disk_usage(directory)
    available = disk.free / 2**30
    return {
        "ok": hours is not None and 0 <= hours <= age and available >= minimum,
        "backupHours": round(hours, 2) if hours is not None else None,
        "freeGiB": round(available, 2),
    }


async def endpoint_health(origin, days):
    url = urlsplit(origin)
    if url.scheme != "https":
        return {"ok": False, "error": "HTTPS required"}
    try:
        async with asyncio.timeout(12):
            _, writer = await asyncio.open_connection(
                url.hostname, url.port or 443, ssl=ssl.create_default_context(), server_hostname=url.hostname
            )
            try:
                cert = writer.get_extra_info("peercert")
                remaining = (ssl.cert_time_to_seconds(cert["notAfter"]) - time.time()) / 86400
            finally:
                writer.close()
                await writer.wait_closed()
            async with httpx.AsyncClient(trust_env=False, timeout=5) as client:
                response = await client.get(origin + "/health/ready")
                ready = response.status_code == 200 and response.json().get("status") == "ready"
            return {"ok": remaining >= days and ready, "ready": ready, "certificateDays": int(remaining)}
    except (OSError, httpx.HTTPError, TimeoutError, ValueError, AttributeError, KeyError):
        return {"ok": False, "error": "TLS or readiness failed"}


async def monitor_site(db, args):
    if min(args.age_hours, args.min_free_gib, args.certificate_days) < 1:
        raise ValueError("Thresholds must be positive.")
    if not args.directory.is_dir():
        raise ValueError("Select the dedicated backup directory.")
    storage = await asyncio.to_thread(storage_health, args.directory, args.age_hours, args.min_free_gib)
    site = await endpoint_health(db.settings.public_origin, args.certificate_days)
    return {"ok": storage["ok"] and site["ok"], "storage": storage, "site": site}
