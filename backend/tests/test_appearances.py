"""Exercise the real API, immutable plans and file authorization in isolated databases."""

import base64
import json
from uuid import uuid4

from test_areas import choose, login, two_shops
from test_factory import SHOP, STAFF, STATION, checked, http, me, workspace, write
from test_factory import site as site
from test_layouts import SHELF, glb, plan, prop, scene


def shape(data, key):
    return next(m["id"] for m in data["sceneModels"] if m["builtin"] and m["shape"] == key)


def pose(data, station):
    return next(s for area in data["layouts"] for s in area["stations"] if s["id"] == station)


async def machine(admin, station_type="lathe"):
    return await write(
        admin,
        "resource.save",
        code="001",
        name="车床",
        type="machine",
        unit="台",
        brand="红星",
        **({"stationType": station_type} if station_type else {}),
    )


async def lathe(admin, code="CNC-03", x=-5):
    return await write(
        admin, "station.save", **{**STATION, "code": code, "name": "车削", "type": "lathe", "x": x}
    )


def device(rid, sid, code="EQ-001"):
    return dict(resourceId=rid, stationId=sid, code=code, source="采购", location="车间")


async def upload(admin, rid, station_ids, light=None, detail=None, expected=200, **kwargs):
    light = light or glb()
    command = dict(
        kind="appearance.upload",
        name="自有车床",
        version="V1",
        fileName="车床.glb",
        fileSize=len(light),
        resourceId=rid,
        type="lathe",
        stationIds=station_ids,
        width=3.2,
        depth=2.0,
        front=90,
    )
    if detail:
        command["detailName"] = "高清.glb"
    command.update(kwargs)
    return await send_binary(admin, command, light + (detail or b""), expected)


async def send_binary(admin, command, body, expected=200):
    metadata = dict(command=command, revision=(await workspace(admin))["revision"], nonce=uuid4().hex)
    response = await checked(
        admin.post(
            SHOP + "/model-originals",
            content=body,
            headers={
                "X-MiniMOM-Model": base64.b64encode(json.dumps(metadata).encode()).decode(),
                "Content-Type": "application/octet-stream",
            },
        ),
        expected,
    )
    return response["id"] if expected == 200 else response["error"]["code"]


async def test_framed_appearance_upload_checks_byte_boundaries_and_preserves_files(site):
    _, admin = site
    rid = await machine(admin)
    light, detail = glb(), glb()[:-4] + bytes(4)
    command = dict(
        kind="appearance.upload",
        resourceId=rid,
        stationIds=[],
        name="批量换版 · 车床",
        version="V1",
        type="lathe",
        fileName="展示.glb",
        fileSize=len(light),
        detailName="全景.glb",
        width=3.2,
        depth=2.0,
    )
    metadata = dict(command=command, revision=(await workspace(admin))["revision"], nonce=uuid4().hex)
    prefix = json.dumps(metadata, ensure_ascii=False).encode().ljust(8192)

    async def send(length):
        return await admin.post(
            SHOP + "/model-originals",
            content=prefix + light + detail,
            headers={"X-MiniMOM-Model": f"json:{length}", "Content-Type": "application/octet-stream"},
        )

    for invalid in (0, -1, "NaN", 32769, len(prefix + light + detail)):
        assert (await send(invalid)).status_code == 422
    await checked(send(len(prefix)))
    await me(admin)
    state = await workspace(admin)
    mid = state["resources"][0]["appearanceId"]
    assert (await admin.get(SHOP + f"/scene-models/{mid}/shop")).content == light
    assert (await admin.get(SHOP + f"/scene-models/{mid}/detail")).content == detail


async def test_shared_facility_without_stock_or_engineering_files(site):
    _, admin = site
    command = dict(**SHELF, kind="facility.upload", fileName="零件架.glb")
    assert await send_binary(admin, command, glb(True), 409) == "scene_source"
    await send_binary(admin, {**command, "type": "lathe"}, glb(), 422)
    mid = await send_binary(admin, command, glb())
    await me(admin)
    state = await workspace(admin)
    assert not state["resources"] and not state["stations"]
    rack = next(m for m in state["sceneModels"] if m["id"] == mid)
    assert rack["custom"] and rack["facilityFile"] and not rack["resourceId"]
    path = SHOP + f"/scene-models/{mid}/"
    assert (await admin.get(path + "shop")).content == glb()
    await checked(admin.get(path + "detail"), 404)
    placement = plan(state)
    placement["fixtures"] = [prop(mid), prop(mid, -5)]
    await write(admin, "layout.save", **placement)
    assert await write(admin, "scene.status", id=mid, active=False, expected=409) == "scene_in_use"


async def test_default_new_install_override_and_selective_sync(site):
    _, admin = site
    rid = await machine(admin)
    sid, other = await lathe(admin), await lathe(admin, "CNC-05", 5)
    start = await workspace(admin)
    assert start["resources"][0]["appearanceId"] is None
    assert start["resources"][0]["brand"] == "红星"
    compact, flat, standard = (shape(start, k) for k in ("compact", "flat", "lathe"))
    assert pose(start, sid)["modelId"] == standard
    await write(admin, "appearance.save", resourceId=rid, modelId=compact)
    assert not (await workspace(admin))["resources"][0]["assets"]
    aid = await write(admin, "asset.save", **device(rid, sid))
    await write(admin, "asset.save", **device(rid, other, "EQ-002"))
    current = await workspace(admin)
    original = pose(current, sid)
    assert original["modelId"] == compact and original["angle"] == 20
    await write(admin, "appearance.save", resourceId=rid, modelId=flat)
    await write(admin, "asset.save", id=aid, **{**device(rid, sid), "location": "车削区"})
    current = await workspace(admin)
    assert pose(current, sid) == original
    assert pose(current, other)["modelId"] == compact
    await write(admin, "appearance.save", resourceId=rid, assetId=aid, modelId=standard)
    before = await workspace(admin)
    assert pose(before, sid)["modelId"] == standard
    assert (
        await write(
            admin, "appearance.save", resourceId=rid, modelId=flat, stationIds=[other, sid], expected=409
        )
        == "appearance_override"
    )
    assert pose(await workspace(admin), other)["modelId"] == compact
    await write(admin, "appearance.save", resourceId=rid, modelId=flat, stationIds=[other])
    assert (
        await write(
            admin,
            "appearance.save",
            resourceId=rid,
            revision=before["revision"],
            modelId=compact,
            expected=409,
        )
        == "revision_conflict"
    )
    pinned = await workspace(admin)
    assert pose(pinned, other)["modelId"] == flat and pose(pinned, sid)["modelId"] == standard
    attempt = plan(pinned)
    attempt["stations"][0]["modelId"] = compact
    assert await write(admin, "layout.save", **attempt, expected=409) == "appearance_pinned"
    await write(admin, "appearance.save", resourceId=rid, assetId=aid, modelId=None)
    restored = await workspace(admin)
    assert pose(restored, sid) == {**original, "modelId": flat}
    old = restored["resources"][0]["appearanceHistory"][1]["modelId"]
    assert old == compact and not restored["resources"][0]["models"]
    await write(admin, "appearance.save", resourceId=rid, modelId=old, stationIds=[sid])
    result = await workspace(admin)
    assert pose(result, sid) == original and pose(result, other)["modelId"] == flat
    assert any(p["plan"]["stations"][0]["modelId"] == flat for p in scene(result)["history"])
    assert (
        await write(admin, "appearance.save", resourceId=rid, modelId=shape(result, "mill"), expected=409)
        == "appearance_type"
    )


async def test_publish_and_rollback_footprint_file_and_permissions(site):
    app, admin = site
    rid, sid, other = await machine(admin), await lathe(admin, x=-2), await lathe(admin, "CNC-05", 3)
    aid = await write(admin, "asset.save", **device(rid, sid))
    before = await workspace(admin)
    assert await upload(admin, rid, [sid], detail=glb(True), expected=409) == "scene_source"
    assert await upload(admin, rid, [sid], width=9, expected=409) == "layout_overlap"
    unchanged = await workspace(admin)
    assert unchanged["revision"] == before["revision"] and unchanged["resources"][0]["models"] == []
    assert not scene(unchanged)["history"]
    detail = glb()[:-4] + bytes(4)
    await upload(admin, rid, [sid], detail=detail)
    await me(admin)
    data = await workspace(admin)
    spec = data["resources"][0]
    mid = spec["appearanceId"]
    visual = next(m for m in data["sceneModels"] if m["id"] == mid)
    assert visual["detailed"] and visual["front"] == 90 and visual["resourceId"] == rid
    assert len(spec["models"]) == 2 and pose(data, sid)["modelId"] == mid
    for doc in spec["models"]:
        assert await write(admin, "model.revoke", id=doc["id"], expected=409) == "scene_source_in_use"
    assert await write(admin, "scene.status", id=mid, active=False, expected=409) == "appearance_in_use"
    staff = {**STAFF, "stationIds": [sid], "roles": ["operator"]}
    pid = await write(admin, "person.save", **staff)
    path = SHOP + f"/scene-models/{mid}/"
    async with http(app) as worker:
        await login(worker, STAFF["login"])
        public = await workspace(worker)
        assert not public["resources"][0]["models"] and public["sceneModels"][0]["fileId"] is None
        assert (await worker.get(path + "shop")).content == glb()
        assert (await worker.get(path + "detail")).content == detail
        await checked(worker.get(SHOP + "/files/" + visual["fileId"]), 403)
        await write(worker, "appearance.save", resourceId=rid, modelId=mid, expected=403)
        await write(admin, "person.save", id=pid, **{**staff, "stationIds": [other]})
        await login(worker, STAFF["login"])
        await checked(worker.get(path + "shop"), 404)
    await write(admin, "asset.save", id=aid, **device(rid, None))
    assert pose(await workspace(admin), sid)["modelId"] == shape(data, "lathe")
    await write(admin, "asset.save", id=aid, **device(rid, other))
    assert pose(await workspace(admin), other)["modelId"] == mid


async def test_scoped_sync_and_incompatible_install(site):
    _, admin = site
    a, _, sid, other = await two_shops(admin)
    rid = await machine(admin, None)
    data = await workspace(admin)
    gantry = shape(data, "gantry")
    await write(admin, "appearance.save", resourceId=rid, modelId=shape(data, "drill"))
    assert (
        await write(admin, "asset.save", **device(rid, sid), confirmStationType="mill", expected=409)
        == "station_type_appearance"
    )
    assert not (await workspace(admin))["resources"][0]["assets"]
    await write(admin, "appearance.save", resourceId=rid, modelId=shape(data, "mill"))
    await write(admin, "asset.save", **device(rid, sid), confirmStationType="mill")
    await write(admin, "asset.save", **device(rid, other, "EQ-002"))
    await choose(admin, a)
    assert (
        await write(
            admin, "appearance.save", resourceId=rid, modelId=gantry, stationIds=[other], expected=403
        )
        == "station_denied"
    )
    await write(admin, "appearance.save", resourceId=rid, modelId=gantry, stationIds=[sid])
    await choose(admin, None)
    data = await workspace(admin)
    assert pose(data, sid)["modelId"] == gantry
    assert pose(data, other)["modelId"] == shape(data, "mill")


async def test_other_area_cannot_place_private_model_but_can_preview_shared_spec(site):
    _, admin = site
    a, b, sid, other = await two_shops(admin)
    rid = await machine(admin, "mill")
    await write(admin, "asset.save", **device(rid, sid))
    await choose(admin, a)
    await upload(admin, rid, [sid], type="mill")
    await me(admin)
    state = await workspace(admin)
    mid = state["resources"][0]["appearanceId"]
    original = state["resources"][0]["models"][0]["fileId"]
    await choose(admin, b)
    scoped = await workspace(admin)
    assert all(m["id"] != mid for m in scoped["sceneModels"])
    path = SHOP + f"/scene-models/{mid}/shop"
    await checked(admin.get(path), 403)
    forged = plan(scoped, b)
    forged["stations"][0]["modelId"] = mid
    assert await write(admin, "layout.save", **forged, expected=403) == "station_denied"
    await choose(admin, None)
    await write(admin, "asset.save", **device(rid, other, "EQ-002"))
    await choose(admin, b)
    assert pose(await workspace(admin), other)["modelId"] == mid
    assert (await admin.get(path)).content == glb()
    await checked(admin.get(SHOP + "/files/" + original), 404)


async def test_archived_display_reuse_and_unplaced_version_protection(site):
    _, admin = site
    sid = await lathe(admin)
    rid = await machine(admin)
    await upload(admin, rid, [])
    await me(admin)
    await write(admin, "asset.save", **device(rid, sid))
    state = await workspace(admin)
    spec = state["resources"][0]
    first = spec["appearanceId"]
    source_id = spec["models"][0]["id"]
    await write(
        admin,
        "appearance.link",
        resourceId=rid,
        sourceId=source_id,
        name="车床 · 正向",
        type="lathe",
        width=3.1,
        depth=2,
        front=0,
    )
    state = await workspace(admin)
    assert len(state["resources"][0]["models"]) == 1
    assert state["resources"][0]["appearanceId"] != first
    assert pose(state, sid)["modelId"] == first
    layout = plan(state)
    layout["stations"][0]["placed"] = False
    await write(admin, "layout.save", **layout)
    assert await write(admin, "scene.status", id=first, active=False, expected=409) == "appearance_in_use"
    await write(admin, "appearance.save", resourceId=rid, modelId=first)
    assert (await workspace(admin))["resources"][0]["appearanceId"] == first
