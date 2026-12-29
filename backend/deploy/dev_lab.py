"""Build and validate the isolated 8200 copy of the Xingqiao demo. No live synchronisation."""

import hashlib
import json
import os
import secrets
import shutil
import sqlite3
import subprocess
import sys
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

from minimom import practice
from minimom.mdc.commission import ensure_agent
from minimom.mdc.lab import MACHINES, REFITTED
from minimom.mdc.profiles import registry
from minimom.mdc.showcase import Demonstrator

ROOT = Path(__file__).resolve().parents[1]
TEMPLATE = "experience/practice/template"


def endpoint(name: str, offset: int) -> str:
    port = MACHINES[name].ua_port
    if port is None:
        return f"http://127.0.0.1:{5062 + offset}"
    return f"opc.tcp://127.0.0.1:{port + offset}/minimom/"


def local(directory: Path, name: str) -> Path:
    path = directory / name
    if path.resolve() != path or not practice.private(path):
        raise SystemExit(f"需要独立的私有文件，缺失或存在共享链接、权限过宽：{name}")
    return path


def check(directory: Path) -> None:
    database = local(directory, "minimom.sqlite3")
    if directory.stat().st_mode & 0o077:
        raise SystemExit("请限制开发库目录为当前用户访问。")
    for name in ("experience/experience.sqlite3", "experience/profiles.json", "bin/mtconnect-agent"):
        local(directory, name)
    for name in (practice.DATA, practice.SEAL, "profiles.json"):
        local(directory, f"{TEMPLATE}/{name}")
    if not practice.available(directory / "experience/practice"):
        raise SystemExit("请检查开发版的独立练习目录。")
    if (ROOT.parent / "dist-api").is_symlink():
        raise SystemExit("开发版需要独立的 dist-api。")
    folder = directory / "mdc"
    if os.path.lexists(folder / "trial-output.json"):
        raise SystemExit("8200 不启用模拟采集转发。")
    for name in ("outbox.db", "runtime.db", "collector.lock"):
        if os.path.lexists(folder / name):
            local(folder, name)
    config = local(folder, "mtconnect/agent.cfg").read_text()
    local(folder, "mtconnect/Devices.xml")
    ports = [line.strip() for line in config.splitlines() if line.strip().startswith("Port")]
    hosts = [line.strip() for line in config.splitlines() if line.strip().startswith(("ServerIp", "Host"))]
    if ports != ["Port = 5162", "Port = 7972"] or hosts != ["ServerIp = 127.0.0.1", "Host = 127.0.0.1"]:
        raise SystemExit("8200 的 MTConnect 应使用本机 5162 和 7972。")
    local(folder, "sources.json")
    local(folder, "showcase.json")
    if Demonstrator.load(folder).path != database:
        raise SystemExit("模拟器的样板库路径不正确。")
    sources = registry(folder)
    keys = json.loads(local(folder, "credentials.json").read_text())
    if (
        {s.name for s in sources.values()} != REFITTED
        or not all(s.simulated and s.endpoint == endpoint(s.name, 100) for s in sources.values())
        or keys.keys() != sources.keys()
    ):
        raise SystemExit("8200 只接受独立的十路本地模拟采集配置。")
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as db:
        for cid, key in keys.items():
            row = db.execute(
                "SELECT token_hash, revoked_at FROM machine_channels WHERE id=?", (cid,)
            ).fetchone()
            if not row or (row[1] is None and hashlib.sha256(key.encode()).hexdigest() != row[0]):
                raise SystemExit("采集授权与开发库不匹配，请核对副本和通道凭据。")


def copy_sample(source: Path, dest: Path) -> None:
    for name in ("minimom.sqlite3", "experience/experience.sqlite3"):
        original = local(source, name)
        # Use the verified SQLite online snapshot. This also invalidates copied sessions and tickets.
        subprocess.run(
            [sys.executable, "-m", "minimom", "backup", "--output", dest / name],
            cwd=ROOT,
            env={"MINIMOM_DATABASE_URL": f"sqlite+aiosqlite:///{original}", "PATH": os.defpath},
            check=True,
        )
        with closing(sqlite3.connect((dest / name).as_uri() + "?mode=ro", uri=True)) as db:
            for table in ("assistant_credentials", "model_clients"):
                if db.execute(f"SELECT 1 FROM {table} LIMIT 1").fetchone():
                    raise SystemExit("样板包含外部服务授权，请先准备脱敏副本。")
            if not db.execute("SELECT 1 FROM business_changes WHERE action='showcase.install'").fetchone():
                raise SystemExit("仅支持星桥精密样板库。")
    shutil.copyfile(local(source, "experience/profiles.json"), dest / "experience/profiles.json")
    # The immutable practice template is checked by file digest. An SQLite backup changes its bytes.
    template = dest / TEMPLATE
    template.mkdir(parents=True)
    seal = local(source, f"{TEMPLATE}/{practice.SEAL}")
    shutil.copyfile(seal, template / practice.SEAL)
    expected = json.loads((template / practice.SEAL).read_text())
    for name in (practice.DATA, "profiles.json"):
        shutil.copyfile(local(source, f"{TEMPLATE}/{name}"), template / name)
        if practice.digest(template / name) != expected[name]:
            raise SystemExit("练习模板与封签不一致。")


def copy_simulator(source: Path, dest: Path) -> None:
    folder = dest / "mdc"
    folder.mkdir()
    sources = json.loads(local(source, "mdc/sources.json").read_text())
    for item in sources:
        name = item["name"]
        if not item["simulated"] or name not in REFITTED or item["endpoint"] != endpoint(name, 0):
            raise SystemExit("只能迁移 8100 样板的本机模拟设备。")
        item["endpoint"] = endpoint(name, 100)
    (folder / "sources.json").write_text(json.dumps(sources, ensure_ascii=False, indent=2))
    shutil.copyfile(local(source, "mdc/showcase.json"), folder / "showcase.json")
    ensure_agent(folder)
    config = folder / "mtconnect/agent.cfg"
    text = config.read_text().replace("Port = 5062", "Port = 5162").replace("Port = 7872", "Port = 7972")
    config.write_text(text)
    agent = dest / "bin/mtconnect-agent"
    agent.parent.mkdir()
    shutil.copyfile(source / "v0999/mtc/usr/bin/agent", agent)
    agent.chmod(0o700)
    # A fresh key per copied channel, never read the 8100 collector credentials or retry queue.
    keys = {cid: secrets.token_hex(32) for cid in registry(folder)}
    with closing(sqlite3.connect((dest / "minimom.sqlite3").as_uri() + "?mode=rw", uri=True)) as db, db:
        active = db.execute("SELECT id FROM machine_channels WHERE revoked_at IS NULL")
        if {cid for (cid,) in active} != keys.keys():
            raise SystemExit("源库活动通道与模拟设备不匹配。")
        db.executemany(
            "UPDATE machine_channels SET token_hash=? WHERE id=?",
            [(hashlib.sha256(key.encode()).hexdigest(), cid) for cid, key in keys.items()],
        )
    (folder / "credentials.json").write_text(json.dumps(keys, indent=2))


def initialize(source: Path, target: Path) -> None:
    if os.path.lexists(target) or target == source:
        raise SystemExit("目标目录已存在，已保留原数据。日常启动请用 npm run dev:8200 -- start。")
    with TemporaryDirectory(dir=target.parent, prefix=".local-8200-") as staging:
        dest = Path(staging) / "data"
        dest.mkdir(mode=0o700)
        copy_sample(source, dest)
        copy_simulator(source, dest)
        check(dest)
        (dest / "development-8200").touch(mode=0o600)
        dest.rename(target)
    print("已创建本机 8200 样板副本。")


if __name__ == "__main__":
    os.umask(0o077)
    if sys.argv[1:] == ["init"]:
        initialize(ROOT.parents[1] / "MomNewFront/backend/.local", ROOT / ".local")
    else:
        check(ROOT / ".local")
