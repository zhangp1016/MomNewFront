"""A scene is reusable for display. Each engineering release is an explicit version and audience."""

import json
from pathlib import Path

from pydantic.json_schema import models_json_schema
from test_appearances import machine, send_binary, shape, upload
from test_factory import SHOP, checked, http, me, workspace, write
from test_factory import site as site
from test_layouts import SHELF, glb, plan, prop
from test_workbench import by_id, encode, person

from minimom.factory.model_access import ModelQuery, OriginalRequest, QueryResult, resolve_original

PREVIEW = SHOP + "/model-access/preview"
CLIENT = dict(name="工艺设计", code="CAM01", access="query")


def test_reserved_schemas_match_the_read_only_resolver():
    path = Path(__file__).resolve().parents[2] / "docs" / "minimom-model-exchange.draft.openapi.json"
    draft = json.loads(path.read_text(encoding="utf-8"))
    _, schemas = models_json_schema(
        [(ModelQuery, "validation"), (OriginalRequest, "validation"), (QueryResult, "serialization")],
        ref_template="#/components/schemas/{model}",
    )
    assert draft["x-enabled"] is False
    assert draft["components"]["schemas"] == schemas["$defs"]


async def version(admin, rid, name):
    result = await write(
        admin,
        "model.upload",
        resourceId=rid,
        name="车削.step",
        version=name,
        purpose="engineering",
        target="通用",
        unit="mm",
        source="内部设计",
        license="企业内部",
        preferred=True,
        content=encode(name.encode()),
    )
    await me(admin)
    return result


async def preview(admin, client, **query):
    body = await checked(admin.post(PREVIEW, json={"clientId": client, "query": query}))
    assert body["externalEnabled"] is False
    return body["models"]


async def original(app, client, mid, factory="main", manifest=None):
    async with app.state.database.sessions() as db:
        request = OriginalRequest(modelVersionId=mid, manifestId=manifest)
        return await resolve_original(db, factory, client, request)


async def test_version_release_is_explicit_and_scoped(site):
    app, admin = site
    # Even the administrator can only preview, never call the P2 software routes.
    for path in ("versions/search", "original"):
        assert (await admin.post("/api/v1/model-exchange/" + path, json={})).status_code == 404
    rid = await machine(admin)
    first = await version(admin, rid, "A")
    assert (await workspace(admin))["modelSharing"] == {"clients": [], "grants": {}, "externalEnabled": False}
    cid = await write(admin, "model.client", **CLIENT)
    other = await write(admin, "model.client", code="CAD02", name="制图", access="download")
    assert not await preview(admin, cid)
    assert (
        await write(admin, "model.publish", id=first, clientIds=[cid], expected=422) == "license_confirmation"
    )
    await write(admin, "model.publish", id=first, clientIds=[cid], confirmed=True)
    newer = await version(admin, rid, "B")
    assert not await preview(admin, other)
    assert not await preview(admin, cid, modelVersionId=newer)
    assert not await preview(admin, cid, purpose="cam")
    assert not await preview(admin, cid, target="专用")
    assert not await preview(admin, cid, resourceCode="other")
    assert not await preview(admin, cid, resourceType="fixture")
    assert not await preview(admin, cid, resourceId="other")
    (entry,) = await preview(admin, cid, resourceCode="001", purpose="engineering", target="通用")
    assert entry["resourceId"] == rid and entry["resourceType"] == "machine"
    assert await preview(admin, cid, resourceType="machine", resourceId=rid) == [entry]
    assert entry["modelVersionId"] == first and entry["version"] == "A"
    assert not entry["preferred"] and not entry["canDownload"]
    assert not await original(app, cid, first)
    assert not {"fileId", "url", "path", "content", "token"}.intersection(entry)
    await checked(admin.post(PREVIEW, json={"clientId": cid, "query": {"purpose": "display"}}), 422)
    await upload(admin, rid, [])
    await me(admin)
    snapshot = await workspace(admin)
    display = next(m for m in snapshot["resources"][0]["models"] if m["id"] not in (first, newer))
    assert (
        await write(admin, "model.publish", id=display["id"], clientIds=[cid], confirmed=True, expected=409)
        == "engineering_only"
    )
    async with http(app) as staff:
        await person(app, admin, staff, ["technician"])
        assert not (await workspace(staff)).get("modelSharing")
        await checked(staff.post(PREVIEW, json={"clientId": cid, "query": {}}), 403)
        await write(staff, "model.publish", id=first, clientIds=[], expected=403)
    await write(admin, "model.client", id=cid, **{**CLIENT, "access": "download"})
    assert not await preview(admin, cid)
    await write(admin, "model.publish", id=first, clientIds=[cid, other], confirmed=True)
    assert (await preview(admin, cid))[0]["canDownload"]
    assert (await original(app, cid, first)).modelVersionId == first
    assert not await original(app, cid, newer)
    assert not await original(app, cid, first, factory="other")
    assert not await original(app, cid, first, manifest="unknown")
    await write(admin, "model.client", id=cid, **CLIENT, active=False)
    assert not await preview(admin, cid)
    assert not await original(app, cid, first)
    await write(admin, "model.client", id=cid, **CLIENT, active=True)
    assert not await preview(admin, cid)
    assert (
        await write(admin, "model.publish", id=first, clientIds=[cid, cid], confirmed=True, expected=422)
        == "invalid_query"
    )
    assert len(await preview(admin, other)) == 1
    await write(admin, "model.publish", id=first, clientIds=[])
    assert not await preview(admin, other)
    await write(admin, "model.publish", id=first, clientIds=[other], confirmed=True)
    await write(admin, "model.revoke", id=first)
    assert not await preview(admin, other)
    assert not await original(app, other, first)
    assert not (await workspace(admin))["modelSharing"]["grants"]


async def test_release_paging_and_spec_deactivation_are_independent_of_preference(site):
    app, admin = site
    rid = await machine(admin)
    cid = await write(admin, "model.client", **{**CLIENT, "access": "download"})
    for version_name in ("A", "B"):
        mid = await version(admin, rid, version_name)
        await write(admin, "model.publish", id=mid, clientIds=[cid], confirmed=True)
    assert (await preview(admin, cid, limit=1))[0]["version"] == "B"
    assert (await preview(admin, cid, limit=1, offset=1))[0]["version"] == "A"
    assert not await preview(admin, cid, offset=2)
    for query in ({"limit": 101}, {"offset": -1}, {"clientId": cid}, {"workshopId": "other"}):
        await checked(admin.post(PREVIEW, json={"clientId": cid, "query": query}), 422)
    values = dict(id=rid, code="001", name="车床", type="machine", unit="台")
    await write(admin, "resource.save", **values, active=False)
    assert not await preview(admin, cid)
    assert not await original(app, cid, mid)
    await write(admin, "resource.save", **values, active=True)
    assert not await preview(admin, cid)
    assert not (await workspace(admin))["modelSharing"]["grants"]


async def test_protected_templates_preserve_assignments_and_layouts(site):
    _, admin = site
    rid = await machine(admin)
    start = await workspace(admin)
    rack, lathe = shape(start, "rack"), shape(start, "compact")
    await write(admin, "appearance.save", resourceId=rid, modelId=lathe)
    placement = plan(start)
    placement["fixtures"] = [prop(rack)]
    await write(admin, "layout.save", **placement)
    for template in (rack, lathe):
        assert await write(admin, "scene.status", id=template, active=False, expected=409) == "scene_default"
        await write(admin, "scene.visibility", id=template, hidden=True)
    data = await workspace(admin)
    assert data["resources"][0]["appearanceId"] == lathe
    assert by_id(data["sceneModels"], rack)["hidden"]
    movement = plan(data)
    movement["fixtures"][0]["x"] = 3
    await write(admin, "layout.save", **movement)
    movement["fixtures"].append(prop(rack, -4))
    assert await write(admin, "layout.save", **movement, expected=409) == "preset_hidden"
    copied = await write(admin, "scene.copy", id=lathe, width=3.2, depth=2, name="一号车床", code="C-1")
    info = by_id((await workspace(admin))["sceneModels"], copied)
    assert info["templateId"] == lathe and info["shape"] == "compact" and not info["builtin"]
    await write(admin, "appearance.save", resourceId=rid, modelId=copied)
    assert (
        await write(admin, "appearance.save", resourceId=rid, modelId=lathe, expected=409) == "preset_hidden"
    )
    assert await write(admin, "scene.status", id=copied, active=False, expected=409) == "appearance_in_use"
    await write(admin, "scene.visibility", id=lathe, hidden=False)
    await write(admin, "appearance.save", resourceId=rid, modelId=lathe)
    await write(admin, "scene.status", id=copied, active=False)
    await write(admin, "scene.visibility", id=rack, hidden=False)
    await write(admin, "layout.save", **movement)


async def test_neutral_facility_has_no_inventory_or_engineering_file(site):
    _, admin = site
    cmd = dict(**SHELF, kind="facility.upload", fileName="物流转台.glb")
    key = await send_binary(admin, {**cmd, "type": "facility"}, glb())
    await me(admin)
    data = await workspace(admin)
    item = by_id(data["sceneModels"], key)
    assert item["type"] == "facility" and item["facilityFile"]
    assert not data["resources"]
    layout = plan(data)
    layout["fixtures"] = [prop(key)]
    await write(admin, "layout.save", **layout)
    assert not (await workspace(admin))["stations"]


async def test_hidden_preset_keeps_type_mapping_but_cannot_be_selected_for_new_types(site):
    _, admin = site
    horizontal = shape(await workspace(admin), "horizontal")
    base = dict(group="加工中心", shape="horizontal")
    tid = await write(admin, "equipment.type", name="精密卧加", **base)
    await write(admin, "scene.visibility", id=horizontal, hidden=True)
    await write(admin, "equipment.type", id=tid, name="精密卧式加工中心", **base)
    assert await write(admin, "equipment.type", name="新类型", **base, expected=409) == "preset_hidden"
    spec = dict(type="machine", code="HMC-77", name="卧式加工中心", unit="台", equipmentTypeId="hmc")
    rid = await write(admin, "resource.save", **spec)
    assert not by_id((await workspace(admin))["resources"], rid).get("appearanceId")
    assert (
        await write(admin, "resource.save", id=rid, useTypeAppearance=True, **spec, expected=409)
        == "preset_hidden"
    )
    await write(admin, "scene.visibility", id=horizontal, hidden=False)
    await write(admin, "resource.save", id=rid, useTypeAppearance=True, **spec)
    assert by_id((await workspace(admin))["resources"], rid)["appearanceId"] == horizontal
