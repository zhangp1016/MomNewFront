"""Exercise numbering through the same transaction, scope and receipt path as the UI."""

import asyncio
from uuid import uuid4

from test_areas import login, two_shops
from test_factory import SHOP, STAFF, http, workspace, write
from test_factory import site as site

SPEC = {"type": "machine", "name": "立式加工中心", "unit": "台", "stationType": "mill"}
AUTO = {**SPEC, "autoNumber": True}
ASSET = {"autoNumber": True, "location": "待装区", "source": "自购"}


async def by_id(client, rid):
    return next(r for r in (await workspace(client))["resources"] if r["id"] == rid)


async def test_automatic_manual_and_receipt_replay(site):
    _, admin = site
    rules = (await workspace(admin))["resourceNumbering"]
    assert rules["machine"] == {"prefix": "SB", "digits": 4, "automatic": True}
    assert not rules["asset"]["automatic"]
    await write(admin, "resource.save", **SPEC, code="SB-0001", active=False)
    await write(admin, "resource.save", **SPEC, code="SB-0003")
    for bad in [{}, {"code": "  "}, {"autoNumber": True, "code": "X"}]:
        await write(admin, "resource.save", **SPEC, **bad, expected=422)
    nonce = uuid4().hex
    rid = await write(admin, "resource.save", nonce=nonce, **AUTO)
    assert (await by_id(admin, rid))["code"] == "SB-0002"
    assert await write(admin, "resource.save", nonce=nonce, **AUTO) == rid
    await write(admin, "resource.save", id=rid, **AUTO, expected=422)
    await write(admin, "resource.save", id=rid, **SPEC, code="CUSTOM")
    other = await write(admin, "resource.save", **AUTO)
    assert (await by_id(admin, other))["code"] == "SB-0004"
    assert await write(admin, "resource.save", **SPEC, code="CUSTOM", expected=409) == "duplicate_record"


async def test_custom_prefix_counter_and_scope(site):
    app, admin = site
    rules = (await workspace(admin))["resourceNumbering"]
    for bad in ({"prefix": "sw"}, {"prefix": "-X"}, {"digits": 9}, {"prefix": "X" * 13}):
        invalid = {**rules, "machine": {**rules["machine"], **bad}}
        await write(admin, "resource.numbering", rules=invalid, expected=422)
    await write(admin, "resource.numbering", rules={}, expected=422)
    for prefix, digits, expected in [
        ("cnc-机", 3, "CNC-机-001"),
        ("MX", 6, "MX-000001"),
        ("CNC-机", 5, "CNC-机-00002"),
    ]:
        rules["machine"] = {"prefix": prefix, "digits": digits, "automatic": False}
        await write(admin, "resource.numbering", rules=rules)
        rid = await write(admin, "resource.save", **AUTO)
        assert (await by_id(admin, rid))["code"] == expected
    a, _, _, _ = await two_shops(admin)
    fields = {k: v for k, v in STAFF.items() if k not in {"roles", "stationIds"}}
    await write(
        admin,
        "person.save",
        **fields,
        assignments=[{"areaId": a, "roles": ["technician"], "stationIds": None}],
    )
    async with http(app) as user:
        await login(user, "zhang", a)
        assert (await workspace(user))["resourceNumbering"]["machine"]["digits"] == 5
        await write(user, "resource.numbering", rules=rules, expected=403)
        rid = await write(user, "resource.save", **AUTO)
        assert (await by_id(admin, rid))["code"] == "CNC-机-00003"


async def test_failed_install_does_not_consume_a_number_and_batches_share_inventory(site):
    _, admin = site
    area, _, station, _ = await two_shops(admin)
    machine = await write(admin, "resource.save", **AUTO)
    await write(admin, "asset.save", **ASSET, resourceId=machine, areaId=area, stationId=station)
    assert (
        await write(admin, "asset.save", **ASSET, resourceId=machine, stationId=station, expected=409)
        == "machine_bound"
    )
    nonce = uuid4().hex
    aid = await write(admin, "asset.save", nonce=nonce, **ASSET, resourceId=machine)
    assert await write(admin, "asset.save", nonce=nonce, **ASSET, resourceId=machine) == aid
    await write(admin, "asset.save", **ASSET, resourceId=machine, id=aid, expected=422)
    assert {a["code"] for a in (await by_id(admin, machine))["assets"]} == {"SW-0001", "SW-0002"}
    await write(admin, "asset.save", resourceId=machine, code="PC-0001", location="A", source="采购")
    for i, kind in enumerate(("material", "toolAssembly"), 2):
        rid = await write(
            admin, "resource.save", name="耗材", type=kind, unit="件", autoNumber=True, consumable=i == 3
        )
        await write(admin, "asset.save", **ASSET, resourceId=rid, quantity=100)
        asset = (await by_id(admin, rid))["assets"][0]
        assert asset["code"] == f"PC-{i:04}" and asset["balance"] == 100


async def test_simultaneous_creates_require_review_before_allocating_a_second_number(site):
    _, admin = site
    revision = (await workspace(admin))["revision"]

    async def submit():
        return await admin.post(
            SHOP + "/commands",
            json={"revision": revision, "nonce": uuid4().hex, "command": {"kind": "resource.save", **AUTO}},
        )

    results = await asyncio.gather(submit(), submit())
    assert sorted(r.status_code for r in results) == [200, 409]
    assert next(r for r in results if r.status_code == 409).json()["error"]["code"] == "revision_conflict"
    await write(admin, "resource.save", **AUTO)
    assert {r["code"] for r in (await workspace(admin))["resources"]} == {"SB-0001", "SB-0002"}


async def test_import_tool_modes_and_legacy_template(site):
    _, admin = site
    header = "规格编号,规格名称,类别,单位,实物编号或批次号,数量,存放位置,来源,管理方式\n"
    old = "规格编号,规格名称,类别,单位,实物编号,数量,存放位置,来源\n"
    blade = "DJ-0001,刀片,刀具与刀柄,片,PC-0001,8,刀具柜,自购"
    holder = "DJ-0002,刀柄,刀具与刀柄,把,SW-0001,1,刀具柜,自购"
    template = header + blade + ",按批次扣减\n" + holder + ",逐件追溯"
    await write(admin, "directory.import", target="resources", csvText=template)
    more = blade.replace("PC-0001", "T-01")
    await write(admin, "directory.import", target="resources", csvText=old + more)
    conflict = header + more.replace("T-01", "T-02").replace(",8,", ",1,") + ",逐件追溯"
    for text in (
        conflict,
        header + "XX,量具,检测与量具,把,XX1,1,量具柜,自购,按批次扣减",
        header + "XX,刀柄,刀具与刀柄,把,XX2,2,刀具柜,自购,逐件追溯",
    ):
        assert (
            await write(admin, "directory.import", target="resources", csvText=text, expected=409)
            == "csv_conflict"
        )
    records = {r["code"]: r for r in (await workspace(admin))["resources"]}
    assert set(records) == {"DJ-0001", "DJ-0002"}
    assert records["DJ-0001"]["consumable"] and not records["DJ-0002"]["consumable"]
    rid = records["DJ-0001"]["id"]
    await write(admin, "asset.save", resourceId=rid, quantity=4, **ASSET)
    quantities = {a["code"]: a["balance"] for a in (await by_id(admin, rid))["assets"]}
    assert quantities == {"PC-0001": 8, "T-01": 8, "PC-0002": 4}
