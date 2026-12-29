"""Product navigation, manufacturing status, scope and history regressions on disposable databases."""

import os
from time import perf_counter
from uuid import uuid4

import pytest
from pydantic import SecretStr
from sqlalchemy import insert
from sqlalchemy.engine import make_url
from test_factory import SHOP, STATION, checked, http, me, setup, workspace, write
from test_factory import site as _site
from test_workbench import PRODUCT, person, publish

from minimom.app import create_app
from minimom.config import Settings
from minimom.factory.tables import Product, ProductTag, Version

catalog = _site
PATH = SHOP + "/product-catalog"


async def browse(client, **params):
    return await checked(client.get(PATH, params=params))


async def part(client, code, **values):
    return await write(client, "product.save", **{**PRODUCT, "code": code, **values})


async def test_three_levels_bulk_move_and_legacy(catalog):
    _, a = catalog
    directory = (await workspace(a))["productCategories"]
    sleeve = next(x for x in directory if x["name"] == "轴套")
    pid = await part(a, "P1", category="轴套")
    pid2 = await part(a, "P2", category="其他旧类")
    root = await write(a, "category.save", name="夹持件")
    child = await write(a, "category.save", name="定位套", parentId=root)
    leaf = await write(a, "category.save", name="精密定位套", parentId=child)
    assert await write(a, "category.save", name="第四层", parentId=leaf, expected=409) == "category_depth"
    assert (
        await write(a, "category.save", name="夹持件", id=root, parentId=leaf, expected=409)
        == "category_cycle"
    )
    assert (
        await write(a, "category.save", name="轴套", id=sleeve["id"], parentId=leaf, expected=409)
        == "category_depth"
    )
    assert await write(a, "category.save", name="夹 持件", expected=409) == "category_duplicate"
    assert await write(a, "category.save", name="定位套", parentId=root, expected=409) == "category_duplicate"
    assert await write(a, "category.delete", id=root, expected=409) == "category_in_use"
    nonce = uuid4().hex
    await part(a, "P1", id=pid, category="轴套", nonce=nonce)
    assert (
        await part(a, "P1", id=pid, category="轴套", categoryId=None, nonce=nonce, expected=409)
        == "idempotency_conflict"
    )
    assert (
        await write(a, "product.classify", productIds=[pid, "bad"], categoryId=leaf, expected=409)
        == "product_selection"
    )
    assert (await browse(a, category=sleeve["parentId"]))["items"][0]["id"] == pid
    assert (await browse(a, category="unclassified"))["items"][0]["category"] == "其他旧类"
    await part(a, "P2", id=pid2, categoryId=None, material="铜")
    assert (await browse(a, category="unclassified"))["items"][0]["category"] == "其他旧类"
    await write(a, "product.classify", productIds=[pid, pid2], categoryId=leaf)
    assert await write(a, "category.delete", id=leaf, expected=409) == "category_in_use"
    await write(a, "category.save", name="同心套", id=leaf, parentId=root)
    page = await browse(a, category=root)
    assert page["total"] == 2 and page["facets"]["categories"][leaf] == 2
    assert {p["category"] for p in page["items"]} == {"同心套"}
    await write(a, "product.classify", productIds=[pid, pid2], categoryId=None)
    await write(a, "category.delete", id=leaf)
    assert (await browse(a, category="unclassified"))["total"] == 2
    await checked(a.get(PATH, params={"category": leaf}), 409)


async def test_search_scopes_picker_history_and_details(catalog):
    await check_search(*catalog)


@pytest.mark.skipif(
    not os.getenv("MINIMOM_TEST_CATALOG_URL"), reason="requires a fresh, isolated PostgreSQL database"
)
async def test_catalog_postgres():
    raw = os.environ["MINIMOM_TEST_CATALOG_URL"]
    url = make_url(raw)
    assert url.drivername == "postgresql+asyncpg" and (url.database or "").startswith("minimom_test_")
    assert not url.host or url.host in {"127.0.0.1", "localhost"}
    assert "host" not in url.query or str(url.query["host"]).startswith("/")
    app = create_app(Settings(environment="local", serve_ui=False, database_url=SecretStr(raw)))
    async with app.router.lifespan_context(app), http(app) as admin:
        await app.state.database.migrate()
        await setup(admin)
        await check_search(app, admin)


async def check_search(app, a):
    station = await write(a, "station.save", **STATION)
    pid = await part(
        a, "P-100", name="定位轴套", category="轴套", partNo="C1234", tags=["试制件", "小批量", "小批量"]
    )
    child = await part(a, "P-101", customer="乙厂", derivedFrom=pid, category="阶梯轴")
    grandchild = await part(a, "P-102", customer="乙厂", derivedFrom=child, active=False)
    await publish(a, pid, "A", [dict(name="外圆车削", stationId=station)])
    v = await write(
        a,
        "version.save",
        productId=pid,
        drawing="B",
        version="B.1",
        operations=[dict(name="粗车", stationId=station)],
    )
    await write(a, "version.decide", id=v, action="submit")
    assert (await browse(a, state="incomplete"))["total"] == 3
    await write(
        a, "file.upload", productId=pid, type="drawing", name="验收专图-Z18.pdf", version="A", content="QUJD"
    )
    await me(a)
    assert (await browse(a, state="incomplete"))["total"] == 2
    assert (await browse(a, q="验收专图 z18 pdf"))["items"][0]["id"] == pid
    assert (await browse(a, q="验收专图", state="incomplete"))["total"] == 0
    compact = await checked(a.get(SHOP + "/workspace?catalog=compact"))
    assert compact["productCatalog"]["active"] == 2
    assert not compact["products"] and not compact["versions"]
    found = await browse(a, q="dw01 甲厂", material="铜", tag="小批量")
    assert found["total"] == 1 and found["items"][0]["id"] == pid
    assert len(found["items"][0]["tags"]) == 2
    assert found["facets"]["pendingCount"] == 1
    assert {v["state"] for v in found["items"][0]["versions"]} == {"published", "submitted"}
    for params in [
        dict(state="ready"),
        dict(state="pending"),
        dict(state="submitted"),
        dict(q="c-1234"),
        dict(q="盘套"),
        dict(operation="外圆车削"),
    ]:
        assert [p["id"] for p in (await browse(a, **params))["items"]] == [pid]
    assert (await browse(a, state="missing"))["items"][0]["id"] == child
    assert (await browse(a, q="%"))["total"] == 0
    assert (await browse(a, mode="order", prefer="乙厂", size=1))["items"][0]["id"] == child
    assert (await browse(a, mode="order", prefer="乙厂", size=1, page=2))["items"][0]["id"] == pid
    assert (await browse(a, mode="order", state="inactive"))["total"] == 0
    assert (await browse(a, mode="order", customer="甲厂"))["total"] == 1
    entry = await checked(a.get(f"{PATH}/{child}"))
    assert {p["id"] for p in entry["family"]} == {pid, child, grandchild}
    assert {p["id"] for p in entry["products"]} == {pid, child}
    assert "decisions" in entry["versions"][0]
    for action in ("open", "favorite"):
        await checked(a.post(f"{PATH}/{pid}/mark", json={"action": action}))
    assert (await browse(a, view="recent"))["items"][0]["id"] == pid
    assert (await browse(a, view="favorite"))["items"][0]["id"] == pid
    assert (await workspace(a))["revision"] == compact["revision"]
    await checked(a.get(PATH + "?size=101"), 422)
    await checked(a.get(PATH + "?tag=x&tag=y"), 422)
    await checked(a.get(PATH + "?unused=y"), 422)
    await checked(a.get(PATH.replace("main", "other")), 403)
    async with http(app) as planner:
        await person(app, a, planner, ["planner"], [])
        assert (await browse(planner, view="favorite"))["total"] == 0
        assert (await browse(planner, view="recent"))["total"] == 0
        assert (await browse(planner, q="验收专图"))["total"] == 0
        assert not (await browse(planner, operation="外圆车削"))["items"]
        assert not (await browse(planner, state="ready"))["items"]
        assert not (await checked(planner.get(f"{PATH}/{pid}")))["versions"]
        await write(planner, "category.save", name="越权", expected=403)
        await write(planner, "product.classify", productIds=[pid], categoryId=None, expected=403)
    await checked(a.post(f"{PATH}/{pid}/mark", json={"action": "unfavorite"}))
    assert not (await browse(a, view="favorite"))["items"]


async def test_v0999_snapshot_and_migration(tmp_path):
    from alembic import command
    from sqlalchemy import text

    from minimom.db import migrations
    from minimom.snapshot import SnapshotError, snapshot

    settings = Settings(
        environment="local",
        serve_ui=False,
        database_url=SecretStr(f"sqlite+aiosqlite:///{tmp_path / 'legacy.db'}"),
    )
    app = create_app(settings)

    def before_catalog(connection):
        config = migrations(settings)
        config.attributes["connection"] = connection
        command.upgrade(config, "0009_appearances")

    async with app.router.lifespan_context(app):
        db = app.state.database
        async with db.engine.begin() as conn:
            await conn.run_sync(before_catalog)
            await conn.execute(
                text(
                    "INSERT INTO workshops (id,name,timezone,active) "
                    "VALUES ('main','厂','Asia/Shanghai',TRUE)"
                )
            )
            await conn.execute(
                text("INSERT INTO factories (id,name,handoff_mode) VALUES ('main','厂','simple')")
            )
            await conn.execute(
                text("""INSERT INTO products
                    (id,workshop_id,code,name,category,material,drawing_no,customer,active)
                    VALUES (:id,'main',:id,'零件',:label,'铜','D1','甲厂',TRUE)"""),
                [
                    dict(id="old1", label="盘类"),
                    dict(id="old2", label="保留旧名称"),
                    dict(id="old3", label="试制件"),
                ],
            )
        with pytest.raises(SnapshotError):
            snapshot(db, tmp_path / "wrong.db")
        assert "0009_appearances" in snapshot(db, tmp_path / "pre.db", from_v0999=True)
        await db.migrate()
        await db.migrate()
        async with db.engine.connect() as conn:
            records = (
                await conn.execute(
                    text("""SELECT p.id, p.category, c.name, t.name
                FROM products p LEFT JOIN product_categories c ON p.category_id=c.id
                LEFT JOIN product_tags t ON p.id=t.product_id ORDER BY p.id""")
                )
            ).all()
            assert records == [
                ("old1", "盘套类零件", "盘套类零件", None),
                ("old2", "保留旧名称", None, None),
                ("old3", "未分类", None, "试制件"),
            ]
        assert db.head in snapshot(db, tmp_path / "post.db")
        with pytest.raises(SnapshotError):
            snapshot(db, tmp_path / "no.db", from_v0999=True)


async def test_retired_station_keeps_published_history_out_of_new_dispatch(catalog):
    _, admin = catalog
    old = await write(admin, "station.save", **STATION)
    new = await write(admin, "station.save", **{**STATION, "code": "CNC-02", "x": 6})
    pid = await part(admin, "P-104")
    await publish(admin, pid, "A", [dict(name="粗加工", stationId=new), dict(name="精加工", stationId=old)])
    await write(admin, "station.save", id=old, active=False, **STATION)
    assert (await browse(admin, state="ready"))["total"] == 0
    await publish(admin, pid, "B", [dict(name="粗加工", stationId=new), dict(name="精加工", stationId=new)])
    ready = await browse(admin, state="ready", mode="order")
    assert ready["total"] == 1
    for versions in (ready["items"][0]["versions"], (await workspace(admin))["versions"]):
        assert {v["version"]: v["effective"] for v in versions} == {"A.1": False, "B.1": True}
        assert all(v["state"] == "published" for v in versions)


async def test_operator_denied(catalog):
    app, admin = catalog
    pid = await part(admin, "TEST")
    async with http(app) as operator:
        await person(app, admin, operator, ["operator"], [])
        await checked(operator.get(PATH), 403)
        await checked(operator.get(f"{PATH}/{pid}"), 403)
        await checked(operator.post(f"{PATH}/{pid}/mark", json={"action": "open"}), 403)
        assert "productCategories" not in await workspace(operator)


async def test_bounded_catalog_on_ten_thousand_products(catalog):
    """Observe latency locally without placing a clock-dependent threshold on CI."""
    app, a = catalog
    station = await write(a, "station.save", **STATION)
    actor = (await me(a))["id"]
    node = next(x for x in (await workspace(a))["productCategories"] if x["name"] == "阶梯轴")
    async with app.state.database.transaction() as db:
        for first in range(0, 10000, 500):
            part_ids = [uuid4().hex for _ in range(500)]
            await db.execute(
                insert(Product),
                [
                    dict(
                        id=pid,
                        workshop_id="main",
                        code=f"PR-{i:05}",
                        customer=f"客户{i % 200:03}",
                        name="定位轴",
                        part_no=f"K-{i:05}",
                        drawing_no=f"DR-{i % 1000:04}",
                        category_id=node["id"],
                        category=node["name"],
                        material="40Cr",
                        active=True,
                    )
                    for i, pid in enumerate(part_ids, first)
                ],
            )
            await db.execute(
                insert(Version),
                [
                    dict(
                        workshop_id="main",
                        product_id=pid,
                        version="V1",
                        drawing="A",
                        operations=[
                            dict(id=uuid4().hex, stationId=station, name="精车", requirements=[], fileIds=[])
                        ],
                        state="published",
                        file_ids=[],
                        decisions=[],
                        author_id=actor,
                    )
                    for pid in part_ids
                ],
            )
            await db.execute(insert(ProductTag), [dict(product_id=pid, name="首单") for pid in part_ids[::5]])
    start = perf_counter()
    compact = await a.get(SHOP + "/workspace?catalog=compact")
    times = {"workspace": perf_counter() - start}
    assert compact.status_code == 200 and not compact.json()["products"]
    assert compact.json()["productCatalog"]["active"] == 10000
    assert len(compact.content) < 100000

    async def measure(key, **params):
        start = perf_counter()
        response = await a.get(PATH, params=params)
        times[key] = perf_counter() - start
        assert response.status_code == 200 and len(response.content) < 100000
        page = response.json()
        assert len(page["items"]) <= params.get("size", 20)
        return page

    page = await measure("first")
    assert page["facets"]["categories"][node["parentId"]] == 10000
    assert page["facets"]["versionCount"] == 10000
    assert len(page["facets"]["customers"]) == 200
    assert (await measure("last", page=99999))["items"][-1]["code"] == "PR-09999"
    match = await measure("identifier", q="k09995 客户195")
    assert match["total"] == 1 and match["items"][0]["code"] == "PR-09995"
    assert (await measure("step+tag", operation="精车", tag="首单", state="ready"))["total"] == 2000
    picker = await measure("order", mode="order", size=8, prefer="客户198", q="DR-0198")
    assert all(x["customer"] == "客户198" for x in picker["items"])
    print(
        "catalog-10000",
        {key: round(t * 1000, 1) for key, t in times.items()},
        "ms",
        len(compact.content),
        "workspace bytes",
    )
