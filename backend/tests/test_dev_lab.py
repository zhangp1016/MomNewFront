"""Tests use disposable local files, never the demonstration or development databases."""

import json
import os
import sqlite3
from contextlib import closing

import pytest

from deploy import dev_lab
from minimom.mdc.lab import REFITTED
from minimom.mdc.profiles import virtual_source


def test_init_preserves_existing_data_and_rejects_missing_source(tmp_path):
    source, target = tmp_path / "source", tmp_path / "dev"
    with pytest.raises(SystemExit, match="私有文件"):
        dev_lab.initialize(source, target)
    assert not target.exists()
    target.mkdir()
    (target / "sample").write_text("keep")
    with pytest.raises(SystemExit, match="已存在"):
        dev_lab.initialize(source, target)
    assert (target / "sample").read_text() == "keep"


@pytest.mark.parametrize("link", ["symlink_to", "hardlink_to"])
def test_preflight_rejects_shared_files(tmp_path, link):
    original, shared = tmp_path / "demo", tmp_path / "dev"
    original.touch(mode=0o600)
    getattr(shared, link)(original)
    with pytest.raises(SystemExit, match="共享链接"):
        dev_lab.local(tmp_path, "dev")


def test_simulator_copy_has_private_keys_and_dedicated_loopback_endpoints(tmp_path):
    original = tmp_path / "source"
    (original / "mdc").mkdir(parents=True)
    agent = original / "v0999/mtc/usr/bin/agent"
    agent.parent.mkdir(parents=True)
    agent.touch()
    locations = [
        virtual_source(name, channel=name, factory="main", station=name, asset=name).model_dump()
        for name in sorted(REFITTED)
    ]
    (original / "mdc/sources.json").write_text(json.dumps(locations))
    (original / "mdc/showcase.json").write_text(json.dumps({"profile": "xingqiao-v1", "tools": {}}))
    for file in (original / "mdc").iterdir():
        file.chmod(0o600)
    dest = tmp_path / "dev"
    dest.mkdir(mode=0o700)
    practice = dest / dev_lab.TEMPLATE
    practice.mkdir(parents=True)
    practice.parent.chmod(0o700)
    practice.chmod(0o700)
    for directory in (dest / "experience", practice):
        for name in ("profiles.json", "experience.sqlite3", "sample.json"):
            (directory / name).touch(mode=0o600)

    db = dest / "minimom.sqlite3"
    db.touch(mode=0o600)
    with closing(sqlite3.connect(db)) as conn, conn:
        conn.execute("CREATE TABLE machine_channels (id TEXT, token_hash TEXT, revoked_at TEXT)")
        conn.executemany(
            "INSERT INTO machine_channels VALUES(?, 'old', NULL)", [(name,) for name in REFITTED]
        )
    mask = os.umask(0o077)
    try:
        dev_lab.copy_simulator(original, dest)
    finally:
        os.umask(mask)
    dev_lab.check(dest)
    folder = dest / "mdc"
    keys = json.loads((folder / "credentials.json").read_text())
    assert len(set(keys.values())) == len(REFITTED)
    dev_sources = json.loads((folder / "sources.json").read_text())
    assert {s["endpoint"] for s in locations}.isdisjoint(s["endpoint"] for s in dev_sources)
    assert json.loads((original / "mdc/sources.json").read_text()) == locations
    # Even a valid local device must not point back at the demo simulator.
    (folder / "sources.json").write_text(json.dumps(locations))
    with pytest.raises(SystemExit, match="本地模拟"):
        dev_lab.check(dest)
    (folder / "sources.json").write_text(json.dumps(dev_sources))
    keys[next(iter(keys))] = "wrong"
    (folder / "credentials.json").write_text(json.dumps(keys))
    with pytest.raises(SystemExit, match="授权"):
        dev_lab.check(dest)
    (folder / "trial-output.json").touch()
    with pytest.raises(SystemExit, match="转发"):
        dev_lab.check(dest)
