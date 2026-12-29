"""An explicit equipment drop saves placement and ledger binding in one command."""

from uuid import uuid4

from test_appearances import device, lathe, machine, shape
from test_areas import login, two_shops
from test_factory import STAFF, http, workspace, write
from test_factory import site as site
from test_layouts import plan, scene


def new_slot(code, mid, x, **kwargs):
    return dict(code=code, name="加工单元", modelId=mid, angle=0, x=x, z=0, **kwargs)


async def test_existing_and_new_equipment_one_revision_one_ledger_entry(site):
    _, admin = site
    rid = await machine(admin)
    sid = await lathe(admin)
    first = await write(admin, "asset.save", **device(rid, None))
    other = await write(admin, "asset.save", **device(rid, None, "EQ-002"))
    data = await workspace(admin)
    standard, special = shape(data, "compact"), shape(data, "flat")
    await write(admin, "appearance.save", resourceId=rid, modelId=standard)
    await write(admin, "appearance.save", resourceId=rid, assetId=other, modelId=special)
    data = await workspace(admin)
    change = plan(data)
    change["stations"][0].update(installAssetId=first, modelId=standard)
    second = new_slot("CNC-02", standard, 5, installAssetId=other)
    change["stations"].append(second)
    # A stale override on the second device must roll back the first installation too.
    assert await write(admin, "layout.save", **change, expected=409) == "layout_asset_appearance"
    assert (await workspace(admin))["revision"] == data["revision"]
    assert all(not a["stationId"] for a in (await workspace(admin))["resources"][0]["assets"])
    second.update(modelId=special, installAssetId=first)
    assert await write(admin, "layout.save", **change, expected=409) == "layout_asset_duplicate"
    second.update(installAssetId=other, x=-5)
    assert await write(admin, "layout.save", **change, expected=409) == "layout_overlap"
    second.update(x=5)
    nonce = uuid4().hex
    for _ in range(2):
        await write(admin, "layout.save", **change, nonce=nonce, revision=data["revision"])
    after = await workspace(admin)
    assert after["revision"] == data["revision"] + 1
    assert len(scene(after)["history"]) == 1 and "installAssetId" not in str(scene(after))
    by_id = {s["id"]: s for s in scene(after)["stations"]}
    assets = {a["id"]: a for a in after["resources"][0]["assets"]}
    assert assets[first]["stationId"] == sid and by_id[sid]["modelId"] == standard
    assert by_id[assets[other]["stationId"]]["modelId"] == special
    assert all(len([m for m in a["moves"] if m["kind"] == "move"]) == 1 for a in assets.values())
    trial = plan(after)
    trial["stations"].append(new_slot("CNC-09", standard, 0, installAssetId=first))
    assert await write(admin, "layout.save", **trial, expected=409) == "layout_asset_installed"
    fresh = await write(admin, "asset.save", **device(rid, None, "EQ-003"))
    trial = plan(after)
    trial["stations"][0].update(installAssetId=fresh)
    assert await write(admin, "layout.save", **trial, expected=409) == "machine_bound"
    assert len((await workspace(admin))["stations"]) == 2


async def test_layout_install_requires_same_area_and_both_rights(site):
    app, admin = site
    a, b, _, _ = await two_shops(admin)
    rid = await machine(admin)
    other = await write(admin, "asset.save", **device(rid, None), areaId=b)
    local = await write(admin, "asset.save", **device(rid, None, "LOCAL"), areaId=a)
    data = await workspace(admin)
    change = plan(data, a)
    new = new_slot("L-01", shape(data, "lathe"), 5, installAssetId=other)
    change["stations"].append(new)
    await write(admin, "layout.save", **change, expected=403)
    await write(
        admin,
        "person.save",
        **{k: v for k, v in STAFF.items() if k not in ("stationIds", "roles")},
        assignments=[
            dict(areaId=a, roles=["lead"], stationIds=None),
            dict(areaId=b, roles=["keeper"], stationIds=None),
        ],
    )
    new.update(installAssetId=local)
    async with http(app) as supervisor:
        await login(supervisor, STAFF["login"], a)
        await write(supervisor, "layout.save", **change, expected=403)
    assert len((await workspace(admin))["stations"]) == 2
    await write(admin, "layout.save", **change)
    assert len((await workspace(admin))["stations"]) == 3


async def test_reserved_slot_becomes_installed_and_no_stock_is_created(site):
    _, admin = site
    start = await workspace(admin)
    layout = plan(start)
    layout["stations"].append(new_slot("L-08", shape(start, "lathe"), 0, reserved=True))
    await write(admin, "layout.save", **layout)
    data = await workspace(admin)
    assert scene(data)["stations"][0]["reserved"] and not data["resources"]
    assert not data["stations"][0]["machineInstalled"]
    rid = await machine(admin)
    sid = data["stations"][0]["id"]
    aid = await write(admin, "asset.save", **device(rid, sid))
    assert not scene(await workspace(admin))["stations"][0].get("reserved")
    await write(admin, "asset.save", id=aid, **device(rid, None))
    empty = await workspace(admin)
    assert scene(empty)["stations"][0]["reserved"]
    assert not empty["stations"][0]["machineInstalled"]
    assert len(empty["resources"][0]["assets"]) == 1
    retry = plan(empty)
    retry["stations"][0].update(installAssetId=aid, modelId=shape(empty, "compact"))
    assert await write(admin, "layout.save", **retry, expected=409) == "layout_asset_appearance"
    retry["stations"][0]["modelId"] = shape(empty, "lathe")
    await write(admin, "layout.save", **retry)
    after = await workspace(admin)
    assert not scene(after)["stations"][0].get("reserved")
    assert after["resources"][0]["assets"][0]["stationId"] == sid
    assert after["stations"][0]["machineInstalled"]


async def test_station_presence_uses_active_machine_even_without_ledger_access(site):
    app, admin = site
    empty = await lathe(admin)
    installed = await lathe(admin, "CNC-04", 5)
    rid = await machine(admin)
    await write(admin, "asset.save", **device(rid, installed))
    await write(admin, "asset.save", **device(rid, empty, "EQ-OFF"), active=False)
    fixture = await write(admin, "resource.save", code="FIX", name="夹具", type="fixture", unit="套")
    await write(admin, "asset.save", **device(fixture, empty, "JIG"))
    await write(
        admin,
        "person.save",
        **{**STAFF, "roles": ["controller"], "stationIds": [empty, installed]},
    )
    async with http(app) as worker:
        await login(worker, STAFF["login"])
        view = await workspace(worker)
        assert "resources" not in view
        assert {s["id"]: s["machineInstalled"] for s in view["stations"]} == {
            empty: False,
            installed: True,
        }
        assert "EQ-001" not in str(view["stations"])
