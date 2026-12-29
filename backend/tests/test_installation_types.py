"""P0/P1 equipment flows through the normal command API, without touching a live factory."""

from test_appearances import device, pose, shape
from test_areas import choose, login
from test_factory import STAFF, STATION, http, workspace, write
from test_factory import site as site
from test_layout_installation import new_slot
from test_layouts import plan

SPEC = dict(code="SPEC-01", type="machine", unit="台", name="LS1200")


async def test_orientation_storage_and_both_installation_paths(site):
    _, client = site
    rid = await write(client, "resource.save", **SPEC, equipmentTypeId="hmc")
    data = await workspace(client)
    spec = data["resources"][0]
    assert spec["stationType"] == "mill" and spec["appearanceId"] == shape(data, "horizontal")
    vmc = await write(client, "station.save", **STATION, stationProfileId="vmc")
    wrong = device(rid, vmc)
    assert await write(client, "asset.save", **wrong, expected=409) == "station_type_mismatch"
    assert (
        await write(client, "appearance.save", resourceId=rid, modelId=shape(data, "mill"), expected=409)
        == "appearance_type"
    )
    unit = await write(client, "asset.save", **device(rid, None))
    before = await workspace(client)
    edit = plan(before)
    edit["stations"][0].update(installAssetId=unit, modelId=spec["appearanceId"])
    assert await write(client, "layout.save", **edit, expected=409) == "station_type_mismatch"
    edit = plan(before)
    new = new_slot("A02-HMC-001", spec["appearanceId"], 4, installAssetId=unit, stationProfileId="hmc")
    edit["stations"].append(new)
    await write(client, "layout.save", **edit)
    after = await workspace(client)
    installed = after["resources"][0]["assets"][0]["stationId"]
    slot = next(s for s in after["stations"] if s["id"] == installed)
    assert slot["creationSource"] == "equipment" and slot["stationProfileId"] == "hmc"
    assert pose(after, installed)["modelId"] == shape(data, "horizontal")
    assert (
        await write(client, "resource.save", **SPEC, id=rid, equipmentTypeId="vmc", expected=409)
        == "station_type_in_use"
    )
    await write(client, "asset.save", id=unit, **device(rid, None))
    assert pose(await workspace(client), installed)["reserved"]
    await write(client, "asset.save", id=unit, **device(rid, installed))
    await write(client, "asset.save", id=unit, **device(rid, None), retireStation=True)
    end = await workspace(client)
    assert not next(s for s in end["stations"] if s["id"] == installed)["active"]
    assert [s["id"] for s in end["layouts"][0]["stations"]] == [vmc]
    assert not end["resources"][0]["assets"][0]["stationId"]
    assert end["layouts"][0]["history"][0]["plan"]["stations"][0]["placed"] is False


async def test_custom_mixed_profile_and_live_binding_protection(site):
    _, client = site
    custom = dict(name="卧式磨床", group="磨削设备", shape="generic")
    eid = await write(client, "equipment.type", **custom)
    slot = dict(name="综合精加工", prefix="fin", accepts=[eid, "lathe"])
    profile = await write(client, "station.profile", **slot)
    assert (
        await write(client, "station.profile", **{**slot, "name": "其他", "prefix": "FIN"}, expected=409)
        == "station_prefix_duplicate"
    )
    assert (
        await write(
            client,
            "station.profile",
            **{**slot, "name": "另一个", "prefix": "FF", "accepts": ["unknown"]},
            expected=409,
        )
        == "installation_type_unavailable"
    )
    sid = await write(client, "station.save", **STATION, stationProfileId=profile)
    rid = await write(client, "resource.save", **SPEC, equipmentTypeId=eid)
    unit = await write(client, "asset.save", **device(rid, sid))
    view = await workspace(client)
    assert pose(view, sid)["modelId"] == shape(view, "generic")
    assert (
        await write(client, "station.profile", id=profile, **{**slot, "accepts": ["lathe"]}, expected=409)
        == "installation_rule_in_use"
    )
    assert (
        await write(client, "equipment.type", id=eid, **custom, stationProfileIds=[], expected=409)
        == "installation_rule_in_use"
    )
    await write(client, "equipment.type", id=eid, **custom, active=False)
    await write(client, "asset.save", **device(rid, None), id=unit)
    assert (
        await write(client, "asset.save", **device(rid, sid), id=unit, expected=409)
        == "installation_type_unavailable"
    )
    other = await write(client, "resource.save", **{**SPEC, "code": "T"}, equipmentTypeId="lathe")
    other_unit = await write(client, "asset.save", **device(other, sid, "B"))
    current = await workspace(client)
    assert current["stations"][0]["stationProfileId"] == profile
    assert current["stations"][0]["type"] == "lathe"
    assert pose(current, sid)["modelId"] == shape(current, "lathe")
    await write(client, "asset.save", **device(other, None, "B"), id=other_unit)
    await write(client, "equipment.type", id=eid, **custom, stationProfileIds=[profile])
    change = plan(await workspace(client))
    change["stations"][0].update(modelId=shape(current, "generic"), installAssetId=unit)
    await write(client, "layout.save", **change)
    assert (await workspace(client))["stations"][0]["stationProfileId"] == profile


async def test_manual_no_install_and_retirement_rollback(site):
    _, admin = site
    profile = await write(admin, "station.profile", manual=True, name="包装工位", prefix="PK", accepts=[])
    sid = await write(admin, "station.save", **{**STATION, "type": "manual"}, stationProfileId=profile)
    machine = await write(admin, "resource.save", **SPEC, equipmentTypeId="vmc")
    assert await write(admin, "asset.save", **device(machine, sid), expected=409) == "station_type_mismatch"
    sid = await write(admin, "station.save", **{**STATION, "code": "M", "x": 5})
    aid = await write(admin, "asset.save", **device(machine, sid))
    fixture = await write(admin, "resource.save", code="F", name="工装", unit="套", type="fixture")
    await write(admin, "asset.save", **device(fixture, sid, "F001"))
    before = await workspace(admin)
    assert (
        await write(admin, "asset.save", **device(machine, None), id=aid, retireStation=True, expected=409)
        == "station_in_use"
    )
    after = await workspace(admin)
    assert before["revision"] == after["revision"]
    assert next(s for s in after["stations"] if s["id"] == sid)["machineInstalled"]
    await write(admin, "asset.save", **device(machine, None), id=aid)
    assert pose(await workspace(admin), sid)["reserved"]


async def test_legacy_classification_and_enterprise_csv(site):
    _, admin = site
    rid = await write(admin, "resource.save", **SPEC)
    sid = await write(admin, "station.save", **STATION)
    await write(admin, "asset.save", **device(rid, sid), confirmEquipmentTypeId="hmc")
    data = await workspace(admin)
    assert pose(data, sid)["modelId"] == shape(data, "horizontal")
    await write(admin, "resource.save", **SPEC, id=rid, stationType="mill")
    assert (await workspace(admin))["resources"][0]["equipmentTypeId"] == "hmc"
    eid = await write(
        admin, "equipment.type", name="卧式镗床", group="镗床", shape="horizontal", stationProfileIds=["mill"]
    )
    header = "规格编号,规格名称,类别,单位,实物编号或批次号,数量,存放位置,来源,管理方式,设备类型\n"
    body = "R1,镗床,制造设备,台,SW-01,1,库区,自购,逐件追溯,卧式镗床"
    await write(admin, "directory.import", target="resources", csvText=header + body)
    specs = {r["code"]: r for r in (await workspace(admin))["resources"]}
    assert specs["R1"]["equipmentTypeId"] == eid
    assert specs["R1"]["appearanceId"] == shape(data, "horizontal")
    assert not specs["R1"]["assets"][0]["stationId"]


async def test_configuration_requires_factory_admin(site):
    app, admin = site
    cmd = dict(name="车铣", group="车床", shape="compact")
    await write(admin, "person.save", **{**STAFF, "roles": ["keeper"], "stationIds": None})
    async with http(app) as worker:
        await login(worker, STAFF["login"])
        await write(worker, "equipment.type", **cmd, expected=403)
    area = (await workspace(admin))["areas"][0]["id"]
    await write(admin, "area.save", code="A02", name="二车间")
    await choose(admin, area)
    await write(admin, "equipment.type", **cmd, expected=403)


async def test_legacy_preview_is_read_only_and_confirmation_syncs_in_place(site):
    _, admin = site
    old = {**SPEC, "name": "卧式加工中心-LS1200"}
    rid = await write(admin, "resource.save", **old, stationType="mill")
    sid = await write(admin, "station.save", **{**STATION, "code": "A02-VMC-001"})
    await write(admin, "asset.save", **device(rid, sid))
    before = await workspace(admin)
    assert before["resources"][0]["legacyType"]
    assert not before["resources"][0]["appearanceId"]
    assert before["stationPreviews"][sid] == {
        "baseId": shape(before, "mill"),
        "modelId": shape(before, "horizontal"),
    }
    assert pose(before, sid)["modelId"] == shape(before, "mill")
    await write(admin, "layout.save", **plan(before))
    again = await workspace(admin)
    assert pose(again, sid)["modelId"] == shape(before, "mill")
    assert before["stationPreviews"] == again["stationPreviews"]
    await write(
        admin,
        "resource.save",
        **old,
        id=rid,
        equipmentTypeId="hmc",
        useTypeAppearance=True,
        syncStationIds=[sid],
    )
    after = await workspace(admin)
    assert after["stationPreviews"] == {}
    assert after["resources"][0]["equipmentTypeId"] == "hmc"
    assert after["resources"][0]["appearanceId"] == shape(after, "horizontal")
    assert after["stations"][0]["code"] == "A02-VMC-001"
    assert after["resources"][0]["assets"][0]["stationId"] == sid
    assert pose(after, sid)["modelId"] == shape(after, "horizontal")
    for field in ("x", "z", "angle", "placed"):
        assert pose(again, sid)[field] == pose(after, sid)[field]


async def test_legacy_assigned_model_and_override_survive_until_explicit_sync(site):
    _, admin = site
    old = {**SPEC, "name": "卧式加工中心-LS1200"}
    rid = await write(admin, "resource.save", **old, stationType="mill")
    sid = await write(admin, "station.save", **STATION)
    unit = await write(admin, "asset.save", **device(rid, sid))
    vertical = shape(await workspace(admin), "mill")
    await write(admin, "appearance.save", resourceId=rid, assetId=unit, modelId=vertical)
    before = await workspace(admin)
    assert not before["stationPreviews"]
    error = await write(
        admin,
        "resource.save",
        **old,
        id=rid,
        equipmentTypeId="hmc",
        useTypeAppearance=True,
        syncStationIds=[sid],
        expected=409,
    )
    assert error == "station_type_appearance"
    after = await workspace(admin)
    assert after["revision"] == before["revision"]
    assert after["resources"][0]["legacyType"]
    assert after["resources"][0]["assets"][0]["appearanceId"] == vertical


async def test_disabled_profile_cannot_be_added_from_template(site):
    _, admin = site
    record = next(t for t in (await workspace(admin))["typeCatalog"]["stations"] if t["id"] == "mill")
    await write(
        admin, "station.profile", **{k: record[k] for k in ("id", "name", "prefix", "accepts")}, active=False
    )
    assert await write(admin, "station.template", expected=409) == "installation_type_unavailable"
    assert not (await workspace(admin))["stations"]


async def test_sync_rejects_overlapping_footprint_without_partial_type_change(site):
    _, admin = site
    old = {**SPEC, "name": "卧式加工中心-LS1200"}
    rid = await write(admin, "resource.save", **old, stationType="mill")
    sid = await write(admin, "station.save", **{**STATION, "angle": 0})
    await write(admin, "asset.save", **device(rid, sid))
    await write(admin, "station.save", **{**STATION, "angle": 0, "z": 2.8, "code": "CNC-02"})
    before = await workspace(admin)
    error = await write(
        admin,
        "resource.save",
        **old,
        id=rid,
        equipmentTypeId="hmc",
        useTypeAppearance=True,
        syncStationIds=[sid],
        expected=409,
    )
    assert error == "layout_overlap"
    after = await workspace(admin)
    assert after["revision"] == before["revision"]
    assert after["resources"] == before["resources"]
    assert after["layouts"] == before["layouts"]
    assert after["stationPreviews"] == before["stationPreviews"]
