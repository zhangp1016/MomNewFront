"""Build a sealed practice template from packaged fixtures only. Use in an offline CLI process."""

import argparse
import asyncio
import json
import os
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

from sqlalchemy import text

from examples.experience.install import install
from examples.experience.promote import local_settings
from minimom import practice
from minimom.db import Database
from minimom.experience import DIRECTORY

from .baseline import receipt, refine
from .install import balance, verify
from .orders import Scenarios


class PreviousWeek(datetime):
    """Leave time for the original catalogue to precede this week's work orders."""

    @classmethod
    def now(cls, tz=None):
        return datetime.now(tz) - timedelta(days=8)


@contextmanager
def original_week():
    # Only the initial fictitious catalogue predates the simulated production week.
    clock = SimpleNamespace(time=lambda: PreviousWeek.now().timestamp())
    with (
        patch("minimom.identity.service.datetime", PreviousWeek),
        patch("minimom.mdc.commission.datetime", PreviousWeek),
        patch("minimom.identity.tables.time", clock),
    ):
        yield


async def build_sample(directory):
    with original_week():
        await install(directory)  # The installer refuses any pre-existing destination.
    path = directory / practice.DATA
    app = Database(local_settings(path))
    try:
        async with app.transaction() as db:
            await db.execute(text("BEGIN IMMEDIATE"))
            scene = Scenarios(db, False)
            await scene.setup()
            await scene.catalogue()
            await scene.schedule()
            await refine(scene)
            await receipt(scene, 0)
            await balance(db, False)
            if await db.scalar(text("SELECT count(*) FROM login_sessions")):
                raise ValueError("Unexpected sessions in sample")
    finally:
        await app.close()
    if await asyncio.to_thread(verify, path, app.head) != 231:
        raise ValueError("Incomplete practice sample")
    return scene.today.isoformat()


async def prepare_template(directory):
    directory = directory.absolute()
    if directory.is_symlink() or not (directory / "profiles.json").is_file():
        raise ValueError("Choose an installed training directory")
    root = directory / "practice"
    if await asyncio.to_thread(os.path.lexists, root):
        raise FileExistsError("Practice already installed")
    with TemporaryDirectory(dir=directory, prefix=".practice-") as tmp:
        staged = Path(tmp) / "practice"
        staged.mkdir(mode=0o700)
        template = staged / "template"
        day = await build_sample(template)
        meta = {"date": day}
        for name in (practice.DATA, "profiles.json"):
            (template / name).chmod(0o600)
            meta[name] = practice.digest(template / name)
        marker = template / practice.SEAL
        marker.touch(mode=0o600)
        marker.write_text(json.dumps(meta), encoding="utf-8")
        staged.rename(root)
    return day


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, default=DIRECTORY, help="Existing isolated training site")
    print("Prepared independent exercises for", asyncio.run(prepare_template(parser.parse_args().directory)))
