import hashlib
import json
import os
import time
from uuid import uuid4

from test_factory import BASE, SECRET, SHOP, STAFF, STATION, checked, http, me, write
from test_factory import site as site

from minimom.operations import preflight, storage_health, verify_release


async def test_receipt_recovery_is_private_and_never_reexecutes(site):
    app, admin = site
    nonce = uuid4().hex
    url = SHOP + "/receipts/" + nonce
    assert await checked(admin.get(url)) == {"recorded": False}
    await write(admin, "station.save", nonce=nonce, **STATION)
    assert await checked(admin.get(url)) == {"recorded": True, "kind": "station.save", "revision": 1}
    await checked(admin.get(url, params={"id": "1"}), 422)
    await checked(admin.get(url.replace("main", "other")), 403)
    await write(admin, "person.save", **STAFF)
    async with http(app) as other:
        await checked(other.get(url), 401)
        await checked(
            other.post(BASE + "/account/login", json=dict(login=STAFF["login"], password=SECRET)), 204
        )
        await checked(other.get(url), 428)
        await me(other)
        assert await checked(other.get(url)) == {"recorded": False}
    result = await preflight(app.state.database, fresh=True)
    assert not result["ok"] and not result["checks"]["业务库完全为空"]


def test_release_checks_originals_and_unlisted_payloads(tmp_path):
    files = {
        "backend/pyproject.toml": '[project]\nversion="0.99.62"',
        "backend/uv.lock": "locked",
        "backend/minimom/app.py": "# application",
        "dist-api/index.html": '<meta name="minimom-client" content="api"><meta content="0.99.62">',
    }
    hashes = {}
    for name, content in files.items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
        hashes[name] = hashlib.sha256(path.read_bytes()).hexdigest()
    (tmp_path / "pilot-release.json").write_text(json.dumps({"version": "0.99.62", "files": hashes}))
    assert verify_release(tmp_path)
    compiled = tmp_path / "backend/minimom/__pycache__/app.cpython-312.pyc"
    compiled.parent.mkdir()
    compiled.write_bytes(b"cache")
    assert verify_release(tmp_path)
    for name in ("backend/minimom/stray.py", "dist-api/old.js", "backend/minimom/key.txt"):
        path = tmp_path / name
        path.write_text("test")
        assert not verify_release(tmp_path)
        path.unlink()
    (tmp_path / "backend/minimom/app.py").write_text("# changed")
    assert not verify_release(tmp_path)


def test_archive_age_needs_real_nonempty_file_and_disk_space(tmp_path):
    sample = tmp_path / "empty.dump"
    sample.write_bytes(b"")
    (tmp_path / "other.sql").write_bytes(b"payload")
    assert not storage_health(tmp_path, 36, 0)["ok"]
    sample.write_bytes(b"test bytes")
    assert storage_health(tmp_path, 36, 0)["ok"]
    assert not storage_health(tmp_path, 36, 10**9)["ok"]
    for stamp in (time.time() - 37 * 3600, time.time() + 3600):
        os.utime(sample, (stamp, stamp))
        assert not storage_health(tmp_path, 36, 0)["ok"]
