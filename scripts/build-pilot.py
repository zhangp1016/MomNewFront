"""Build a clean Linux pilot ZIP from release inputs, never from a running dist-api tree."""

import argparse
import hashlib
import json
import os
import subprocess
import tempfile
import tomllib
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
RUNTIME = (
    "backend/pyproject.toml",
    "backend/uv.lock",
    "backend/alembic.ini",
    "backend/deploy/minimom.service",
    "backend/deploy/nginx-location.conf",
    "backend/deploy/pilot.md",
    "backend/deploy/trial.md",
    "docs/minimom-readonly.openapi.json",
    "docs/minimom-engineering.openapi.json",
    "THREE-LICENSE.txt",
)
PACKAGES = ("", "identity", "factory", "decisions", "mdc")


def inputs():
    yield from (ROOT / name for name in RUNTIME)
    for package in PACKAGES:
        for module in sorted((BACKEND / "minimom" / package).glob("*.py")):
            if package == "mdc" and module.name in {"commission.py", "simulator.py", "signals.py"}:
                continue
            yield module
    yield BACKEND / "migrations/env.py"
    yield from sorted((BACKEND / "migrations/versions").glob("[0-9][0-9][0-9][0-9]_*.py"))


def build(destination):
    version = tomllib.loads((BACKEND / "pyproject.toml").read_text())["project"]["version"]
    if version != json.loads((ROOT / "package.json").read_text())["version"]:
        raise SystemExit("Backend and client versions differ")
    if destination.exists():
        raise SystemExit("Use an unused output path")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
        ui = Path(tmp).resolve() / "dist-api"
        subprocess.run(
            [
                str(ROOT / "node_modules/.bin/vite"),
                "build",
                "--mode",
                "api",
                "--outDir",
                str(ui),
            ],
            cwd=ROOT,
            check=True,
        )
        index = (ui / "index.html").read_text()
        if 'name="minimom-client" content="api"' not in index or f'content="{version}"' not in index:
            raise SystemExit("Incorrect client build")
        archive = ui.parent / "candidate.zip"
        digests = {}
        with zipfile.ZipFile(archive, "x") as bundle:

            def write(name, content):
                # Do not let the wall clock change the checksum of the same release.
                entry = zipfile.ZipInfo(name)
                entry.create_system = 3
                entry.external_attr = 0o100644 << 16
                bundle.writestr(entry, content, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)

            def include(file, name):
                if file.resolve() != file or not file.is_file() or name in digests:
                    raise ValueError("Unexpected input " + name)
                content = file.read_bytes()
                digests[name] = hashlib.sha256(content).hexdigest()
                write(name, content)

            for file in inputs():
                include(file, file.relative_to(ROOT).as_posix())
            include(ui / "index.html", "dist-api/index.html")
            for asset in sorted((ui / "assets").iterdir()):
                if asset.suffix not in {".js", ".css", ".webp", ".woff2", ".svg"}:
                    raise ValueError("Unexpected UI asset")
                include(asset, "dist-api/assets/" + asset.name)
            manifest = {"version": version, "files": digests}
            write("pilot-release.json", json.dumps(manifest, sort_keys=True, indent=2))
        with zipfile.ZipFile(archive) as check:
            if check.testzip() is not None:
                raise SystemExit("Archive integrity check failed")
        # Publish only when complete. Refuse overwrite even during a concurrent build.
        os.link(archive, destination)
        print(f"{hashlib.sha256(archive.read_bytes()).hexdigest()}  {destination}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    os.umask(0o077)
    build(parser.parse_args().output.absolute())
