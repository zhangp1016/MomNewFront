"""Private, bounded copies of a sealed, generated sample. No import or reset from a live site."""

import hashlib
import json
import re
import secrets
import shutil
import sqlite3
from contextlib import closing
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory

from .factory.fields import ensure

KEY = re.compile(r"[0-9a-f]{24}")
LIMIT = 12
DATA = "experience.sqlite3"
SEAL = "sample.json"


def private(path: Path):
    return (
        path.is_file()
        and not path.is_symlink()
        and path.stat().st_nlink == 1
        and not path.stat().st_mode & 0o077
    )


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def sample_date(directory):
    stamp = directory / SEAL
    if not private(stamp):
        raise ValueError("Missing private practice stamp")
    return date.fromisoformat(json.loads(stamp.read_text(encoding="utf-8"))["date"]).isoformat()


def sites(root):
    if root.is_symlink() or not root.is_dir() or root.stat().st_mode & 0o077:
        return []
    return [path for path in root.iterdir() if KEY.fullmatch(path.name)]


def available(root):
    template = root / "template"
    return (
        root.is_dir()
        and not root.is_symlink()
        and not root.stat().st_mode & 0o077
        and not template.is_symlink()
        and all(private(template / name) for name in (SEAL, DATA, "profiles.json"))
    )


def new_site(root: Path, application_id: int, head: str):
    """Only a server-chosen, freshly built template is eligible. Published copies persist."""
    ensure(available(root), "practice_unavailable", 503)
    ensure(len(sites(root)) < LIMIT, "practice_full")
    template = root / "template"
    stamp = json.loads((template / SEAL).read_text(encoding="utf-8"))
    origin = sample_date(template)
    dest = root / secrets.token_hex(12)
    with TemporaryDirectory(dir=root, prefix=".exercise-") as tmp:
        staging = Path(tmp) / "site"
        staging.mkdir(mode=0o700)
        for name in (DATA, "profiles.json"):
            out = staging / name
            out.touch(mode=0o600)
            shutil.copyfile(template / name, out)
            if digest(out) != stamp[name]:
                raise ValueError("Corrupt practice template")
        url = (staging / DATA).as_uri() + "?mode=ro&immutable=1"
        with closing(sqlite3.connect(url, uri=True)) as db:
            if (
                db.execute("PRAGMA application_id").fetchone()[0] != application_id
                or db.execute("SELECT version_num FROM alembic_version").fetchall() != [(head,)]
                or db.execute("SELECT 1 FROM login_sessions LIMIT 1").fetchone()
                or db.execute(
                    "SELECT count(*) FROM business_changes WHERE action='showcase.install'"
                ).fetchone()[0]
                != 1
            ):
                raise ValueError("Invalid practice template")
        note = staging / SEAL
        note.touch(mode=0o600)
        note.write_text(json.dumps({"date": origin}), encoding="utf-8")
        if dest.exists() or dest.is_symlink():
            raise FileExistsError()
        staging.rename(dest)
    return dest
