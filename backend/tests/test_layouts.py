"""Resource-backed workshop layouts using isolated workspaces and production routes."""

import base64
import json
import struct
from copy import deepcopy
from uuid import uuid4

from test_areas import choose, login, two_shops
from test_factory import SHOP, STAFF, STATION, http, me, workspace, write
from test_factory import site as site

SHELF = dict(code="TOOL", type="rack", name="周转件货架", width=2.4, depth=0.8)


def model(data, kind):
    return next(m["id"] for m in data["sceneModels"] if m["type"] == kind and m["builtin"])


def scene(data, area=None):
    return next(p for p in data["layouts"] if not area or p["areaId"] == area)


def plan(data, area=None):
    return {k: deepcopy(v) for k, v in scene(data, area).items() if k not in ("history", "revision")}


def prop(mid, x=5, z=1):
    return dict(id=uuid4().hex, modelId=mid, x=x, z=z, name="刀具架", angle=0)


async def test_catalogue_and_station_changes_are_atomic(site):
    _, admin = site
    initial = await workspace(admin)
    assert len(initial["sceneModels"]) == 13
    assert {m["shape"] for m in initial["sceneModels"]} == {
        "lathe",
        "compact",
        "flat",
        "mill",
        "gantry",
        "horizontal",
        "generic",
        "manual",
        "drill",
        "qc",
        "rack",
        "cart",
        "bench",
    }
    assert scene(initial)["stations"] == [] and not initial["resources"]
    assert (
        await write(admin, "scene.status", id=model(initial, "mill"), active=False, expected=409)
        == "scene_default"
    )
    mid = await write(admin, "scene.model", **SHELF)
    data = await workspace(admin)
    payload = plan(data)
    payload["stations"].append(
        dict(code="A.01", name="铣削", modelId=model(data, "mill"), angle=45, x=-4, z=0)
    )
    payload["fixtures"].append(prop(mid, -4, 0))
    assert await write(admin, "layout.save", **payload, expected=409) == "layout_overlap"
    unchanged = await workspace(admin)
    assert unchanged["revision"] == data["revision"] and not unchanged["stations"]
    assert not scene(unchanged)["history"]
    payload["fixtures"] = [prop(mid, 11, 0)]
    assert await write(admin, "layout.save", **payload, expected=409) == "layout_outside"
    payload["fixtures"][0]["angle"] = 90
    nonce = uuid4().hex
    for _ in range(2):
        assert (
            await write(admin, "layout.save", **payload, nonce=nonce, revision=data["revision"])
            == payload["areaId"]
        )
    current = await workspace(admin)
    assert len(current["stations"]) == 1 and len(scene(current)["history"]) == 1
    assert not current["resources"] and current["stations"][0]["x"] == -4
    assert (
        await write(admin, "layout.save", **payload, revision=data["revision"], expected=409)
        == "revision_conflict"
    )
    assert await write(admin, "scene.status", id=mid, active=False, expected=409) == "scene_in_use"
    change = plan(current)
    assert await write(admin, "layout.save", **{**change, "stations": []}, expected=409) == "layout_stations"
    assert (
        await write(admin, "layout.save", **{**change, "fixtures": change["fixtures"] * 2}, expected=409)
        == "layout_duplicate"
    )
    change["fixtures"] = []
    await write(admin, "layout.save", **change)
    await write(admin, "scene.status", id=mid, active=False)
    assert await write(admin, "layout.save", **plan(current), expected=409) == "scene_unavailable"
    saved = await workspace(admin)
    assert scene(saved)["history"][1]["plan"]["fixtures"][0]["modelId"] == mid
    assert not scene(saved)["fixtures"]


async def test_unplacing_preserves_assignments_and_checks_ledger(site):
    _, admin = site
    station = await write(admin, "station.save", **STATION)
    owner = await write(admin, "person.save", **{**STAFF, "stationIds": [station]})
    await write(admin, "station.assign", id=station, personId=owner)
    rid = await write(
        admin, "resource.save", code="VMC", name="立加", type="machine", unit="台", stationType="mill"
    )
    await write(
        admin, "asset.save", resourceId=rid, code="EQ01", stationId=station, source="采购", location="车间"
    )
    mid = await write(admin, "scene.model", **{**SHELF, "type": "mill"})
    data = await workspace(admin)
    payload = plan(data)
    payload["stations"][0]["modelId"] = mid
    payload["fixtures"] = [prop(model(data, "rack"), 2, 0)]
    await write(admin, "layout.save", **payload)
    assert (
        await write(admin, "station.save", id=station, **{**STATION, "x": 2}, expected=409)
        == "layout_overlap"
    )
    payload["stations"][0].update(placed=False, x=38)
    await write(admin, "layout.save", **payload)
    await write(admin, "scene.status", id=mid, active=False)
    saved = await workspace(admin)
    entry = saved["stations"][0]
    assert entry["id"] == station and entry["x"] == -6 and entry["owner"] == STAFF["name"] and entry["active"]
    assert saved["resources"][0]["assets"][0]["stationId"] == station
    pose = scene(saved)["stations"][0]
    assert not pose["placed"] and pose["modelId"] == model(saved, "mill")
    restored = plan(saved)
    restored["stations"][0].update(placed=True, x=3, z=-4)
    await write(admin, "layout.save", **restored)
    assert (await workspace(admin))["stations"][0]["x"] == 3


async def test_area_boundaries_and_partial_worker(site):
    app, admin = site
    a, b, station, other = await two_shops(admin)
    data = await workspace(admin)
    layout = plan(data, a)
    layout["room"]["width"] = 31
    layout["stations"][0]["x"] = -10
    layout["fixtures"].append(prop(model(data, "bench")))
    await write(admin, "layout.save", **layout)
    current = await workspace(admin)
    assert scene(current, b)["revision"] is None and scene(current, b)["room"]["width"] == 24
    mixed = deepcopy(layout)
    mixed["stations"][0]["id"] = other
    assert await write(admin, "layout.save", **mixed, expected=409) == "layout_stations"
    await write(
        admin,
        "person.save",
        **{k: v for k, v in STAFF.items() if k not in ("stationIds", "roles")},
        assignments=[dict(areaId=a, roles=["operator"], stationIds=[station])],
    )
    async with http(app) as worker:
        await login(worker, STAFF["login"], a)
        view = await workspace(worker)
        assert [p["areaId"] for p in view["layouts"]] == [a]
        assert not scene(view)["history"] and not scene(view)["fixtures"]
        await write(worker, "layout.save", expected=403, **layout)
        await write(worker, "scene.model", expected=403, **SHELF)
    await choose(admin, b)
    assert [p["areaId"] for p in (await workspace(admin))["layouts"]] == [b]
    await write(admin, "layout.save", expected=403, **layout)
    assert await write(admin, "scene.model", expected=403, **SHELF) == "factory_required"
    await choose(admin, None)
    assert scene(await workspace(admin), a)["revision"] == scene(current, a)["revision"]


def glb(external=False):
    binary = struct.pack("<9f", 0, 0, 0, 1, 1, 0, 0, 1, 1)
    source = dict(
        asset=dict(version="2.0"),
        scenes=[dict(nodes=[0])],
        nodes=[dict(mesh=0)],
        meshes=[dict(primitives=[dict(attributes=dict(POSITION=0))])],
        buffers=[dict(byteLength=len(binary))],
        bufferViews=[dict(buffer=0, byteLength=len(binary))],
        accessors=[
            dict(bufferView=0, count=3, componentType=5126, type="VEC3", min=[0, 0, 0], max=[1, 1, 1])
        ],
    )
    if external:
        source["images"] = [dict(uri="external.png")]
    chunk = json.dumps(source).encode()
    chunk += b" " * (-len(chunk) % 4)
    return (
        struct.pack("<4s4I", b"glTF", 2, 28 + len(chunk) + len(binary), len(chunk), 0x4E4F534A)
        + chunk
        + struct.pack("<2I", len(binary), 0x004E4942)
        + binary
    )


async def test_original_display_model_is_authorized_and_protected(site):
    _, admin = site
    rid = await write(admin, "resource.save", code="VMC", name="立加", type="machine", unit="台")
    for idx, content in enumerate([glb(True), glb()[:-8], glb()]):
        source = await write(
            admin,
            "model.upload",
            name="model.glb",
            version=str(idx),
            resourceId=rid,
            content=base64.b64encode(content).decode(),
            purpose="display",
            unit="mm",
            source="自建",
            license="自用",
            target="车间",
        )
        await me(admin)
        if idx != 2:
            assert await write(admin, "scene.model", expected=409, sourceId=source, **SHELF) == "scene_source"
    mid = await write(admin, "scene.model", sourceId=source, **SHELF)
    catalog = (await workspace(admin))["sceneModels"]
    m = next(i for i in catalog if i["id"] == mid)
    assert m["sourceId"] == source and m["custom"] and m["fileId"]
    assert (await admin.get(SHOP + "/files/" + m["fileId"])).content == glb()
    assert await write(admin, "model.revoke", id=source, expected=409) == "scene_source_in_use"
    await write(admin, "scene.status", id=mid, active=False)
    await write(admin, "model.revoke", id=source)
    assert await write(admin, "scene.status", id=mid, active=True, expected=409) == "scene_source"
