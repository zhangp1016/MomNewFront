"""The ledger and layout editor must agree on where a real machine is installed."""

from test_appearances import shape
from test_areas import login, two_shops
from test_factory import STAFF, STATION, http, workspace, write
from test_factory import site as site
from test_layout_installation import new_slot
from test_layouts import plan

SPEC = dict(type="machine", name="卧式加工中心", unit="台", code="SB-0001")
UNIT = dict(code="EQ-001", source="自购")


async def test_storage_install_move_rename_and_unmount(site):
    _, admin = site
    a, b, left, right = await two_shops(admin)
    rid = await write(admin, "resource.save", **SPEC, stationType="mill")
    fields = dict(**UNIT, resourceId=rid)
    assert await write(admin, "asset.save", **fields, areaId=a, expected=422) == "storage_required"
    aid = await write(admin, "asset.save", **fields, areaId=a, location="待装区 03 号位")
    fields["id"] = aid

    async def current():
        return (await workspace(admin))["resources"][0]["assets"][0]

    assert (
        await write(admin, "asset.save", **fields, areaId=b, stationId=left, expected=409) == "wrong_station"
    )
    # An older client sending both fields must never overwrite the authoritative station.
    await write(admin, "asset.save", **fields, stationId=left, location="误填车间")
    first = await current()
    assert first["location"] == "CNC-01 · 立式加工中心"
    assert first["previousStorage"] == {"areaId": a, "location": "待装区 03 号位"}
    assert "待装区 03 号位 → " in first["moves"][0]["note"]
    assert "误填车间" not in str(first)
    await write(admin, "station.save", **{**STATION, "name": "精加工区"}, id=left, areaId=a)
    assert (await current())["location"] == "CNC-01 · 精加工区"
    await write(admin, "asset.save", **fields, stationId=left)
    assert len((await current())["moves"]) == len(first["moves"])
    await write(admin, "asset.save", **fields, stationId=right)
    moved = await current()
    assert moved["areaId"] == b and moved["stationId"] == right
    assert moved["previousStorage"] == first["previousStorage"]
    assert "精加工区 → 二号铣削车间 / CNC-02" in moved["moves"][0]["note"]
    assert {s["id"]: s["machineInstalled"] for s in (await workspace(admin))["stations"]} == {
        left: False,
        right: True,
    }
    assert await write(admin, "asset.save", **fields, stationId=None, expected=422) == "storage_required"
    assert await write(admin, "asset.save", **fields, location="仓库", expected=409) == "uninstall_required"
    assert (await current())["stationId"] == right
    await write(admin, "asset.save", **fields, stationId=None, areaId=None, location="中心库 07 号位")
    stored = await current()
    assert stored["stationId"] is None and stored["areaId"] is None
    assert stored["location"] == "中心库 07 号位" and "previousStorage" not in stored
    assert stored["moves"][0]["note"].endswith(" → 全厂共享 / 中心库 07 号位")
    assert not any(s["machineInstalled"] for s in (await workspace(admin))["stations"])


async def test_mismatch_without_appearance_and_atomic_layout(site):
    _, admin = site
    rid = await write(admin, "resource.save", **SPEC, stationType="mill")
    sid = await write(admin, "station.save", **{**STATION, "code": "QC-02", "type": "qc"})
    fields = dict(**UNIT, resourceId=rid)
    assert await write(admin, "asset.save", **fields, stationId=sid, expected=409) == "station_type_mismatch"
    aid = await write(admin, "asset.save", **fields, areaId=None, location="收货区")
    before = await workspace(admin)
    edit = plan(before)
    edit["stations"][0].update(installAssetId=aid)
    assert await write(admin, "layout.save", **edit, expected=409) == "station_type_mismatch"
    edit = plan(before)
    edit["stations"].append(new_slot("TURN-1", shape(before, "lathe"), 5, installAssetId=aid))
    assert await write(admin, "layout.save", **edit, expected=409) == "station_type_mismatch"
    assert (await workspace(admin))["revision"] == before["revision"]
    assert (
        await write(admin, "appearance.save", resourceId=rid, modelId=shape(before, "lathe"), expected=409)
        == "appearance_type"
    )
    edit["stations"][-1].update(code="MILL-1", modelId=shape(before, "mill"))
    await write(admin, "layout.save", **edit)
    after = await workspace(admin)
    asset = after["resources"][0]["assets"][0]
    assert asset["location"] == "MILL-1 · 加工单元"
    assert asset["previousStorage"] == {"areaId": None, "location": "收货区"}
    assert len(after["stations"]) == 2
    assert (
        await write(admin, "resource.save", id=rid, **SPEC, stationType="qc", expected=409)
        == "station_type_in_use"
    )
    assert (
        await write(admin, "asset.save", **fields, id=aid, stationId=sid, expected=409)
        == "station_type_mismatch"
    )
    assert (await workspace(admin))["revision"] == after["revision"]


async def test_legacy_first_install_requires_an_authorized_explicit_type(site):
    app, admin = site
    a, _, sid, _ = await two_shops(admin)
    rid = await write(admin, "resource.save", **SPEC)
    fields = dict(**UNIT, resourceId=rid, areaId=a)
    fields["id"] = await write(admin, "asset.save", **fields, location="一车间")
    fields["stationId"] = sid
    assert await write(admin, "asset.save", **fields, expected=409) == "station_type_required"
    assert (
        await write(admin, "asset.save", **fields, confirmStationType="qc", expected=409)
        == "station_type_mismatch"
    )
    await write(
        admin,
        "person.save",
        **{k: v for k, v in STAFF.items() if k not in ("stationIds", "roles")},
        assignments=[dict(areaId=a, roles=["keeper"], stationIds=None)],
    )
    async with http(app) as keeper:
        await login(keeper, STAFF["login"], a)
        await write(keeper, "asset.save", **fields, confirmStationType="mill", expected=403)
    data = await workspace(admin)
    assert data["resources"][0]["stationType"] is None
    edit = plan(data, a)
    edit["stations"][0]["installAssetId"] = fields["id"]
    assert await write(admin, "layout.save", **edit, expected=409) == "station_type_required"
    edit["stations"][0]["confirmStationType"] = "mill"
    await write(admin, "layout.save", **edit)
    after = await workspace(admin)
    assert after["resources"][0]["stationType"] == "mill"
    assert "confirmStationType" not in str(after["layouts"])
    assert after["resources"][0]["assets"][0]["previousStorage"]["location"] == "一车间"


async def test_machine_import_requires_the_correct_type_and_preserves_old_templates(site):
    _, admin = site
    old = "规格编号,规格名称,类别,单位,实物编号或批次号,数量,存放位置,来源,管理方式"
    header = old + ",适用工位类型\n"
    row = "SB-001,加工中心,制造设备,台,SW-01,1,待装区,自购,逐件追溯"
    for kind in ("", "不存在"):
        await write(
            admin, "directory.import", target="resources", csvText=header + row + "," + kind, expected=409
        )
    await write(admin, "directory.import", target="resources", csvText=header + row + ",铣削与加工中心")
    second = row.replace("SW-01", "SW-02")
    await write(
        admin, "directory.import", target="resources", csvText=header + second + ",车床", expected=409
    )
    await write(admin, "directory.import", target="resources", csvText=old + "\n" + second)
    older = row.replace("SB-001", "SB-002").replace("SW-01", "SW-03")
    await write(admin, "directory.import", target="resources", csvText=old + "\n" + older)
    specs = {r["code"]: r for r in (await workspace(admin))["resources"]}
    assert specs["SB-001"]["stationType"] == "mill" and len(specs["SB-001"]["assets"]) == 2
    assert specs["SB-002"]["stationType"] is None
