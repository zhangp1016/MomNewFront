"""Factory cutover, ten real CSV orders and independent paper totals."""

from uuid import uuid4

from test_factory import SHOP, STATION, checked, http, me, workspace, write
from test_factory import site as _site
from test_release import decide
from test_workbench import PRODUCT, person, publish

site = _site


async def test_import_ten_opening_and_reconciliation(site):
    app, a = site
    pid = await write(a, "product.save", **PRODUCT)
    await write(a, "product.save", **{**PRODUCT, "code": "P02", "name": "轴心"})
    sid = await write(a, "station.save", **STATION)
    vid = await publish(a, pid, "A", [dict(name=s, stationId=sid) for s in ("粗车", "精车")])
    body = "订单编号,客户,客户单号,交期,产品编号,数量,备注\n" + "\n".join(
        f"SO-{n},甲厂,PO-{n},2031-05-15,P-01,10,机加" for n in range(10)
    )
    body += "\nSO-0,甲厂,PO-0,2031-05-15,P02,2,机加"
    args = dict(target="orders", csvText=body)

    async def preview(text):
        return (
            await checked(
                a.post(
                    SHOP + "/imports/check", json=dict(kind="directory.import", target="orders", csvText=text)
                )
            )
        )["rows"]

    assert all(not r["problem"] for r in await preview(body))
    bad = body + "\nSO-0,甲厂,PO-0,2031-05-15,P-01,2,机加"
    assert "重复" in (await preview(bad))[-1]["problem"]
    assert await write(a, "directory.import", target="orders", csvText=bad, expected=409) == "csv_conflict"
    assert not (await workspace(a))["orders"]
    token = uuid4().hex
    one = await write(a, "directory.import", **args, nonce=token)
    assert await write(a, "directory.import", **args, nonce=token) == one
    assert all("已存在" in r["problem"] for r in await preview(body))
    d = await workspace(a)
    assert len(d["orders"]) == 10
    assert sorted(sum(i["quantity"] for i in o["items"]) for o in d["orders"]) == [10] * 9 + [12]
    order = next(o for o in d["orders"] if o["id"] == one)
    line = order["items"][0]["id"]
    step = d["versions"][0]["operations"][1]["id"]
    opening = dict(operationId=step, source="一车间 · 张师傅", voucher="WIP-0001", confirmed=True)
    args = dict(number="IN1", quantity=10, lineId=line, versionId=vid, opening=opening)
    day = (await me(a))["workshop"]["businessDate"]
    query = dict(day=day, start="00:00", end="00:00")

    async def shift(**params):
        return await checked(a.post(SHOP + "/operations/reconcile", json={**query, **params}))

    async with http(app) as planner:
        await person(app, a, planner, ["planner"])
        assert await write(planner, "batch.dispatch", **args, expected=403) == "access_denied"
    assert (
        await write(a, "batch.dispatch", **{**args, "opening": dict(opening, confirmed=False)}, expected=422)
        == "opening_step"
    )
    b = await write(a, "batch.dispatch", **args)
    tasks = (await workspace(a))["tasks"]
    assert len(tasks) == 1 and tasks[0]["name"] == "精车" and tasks[0]["firstArticle"] == "pending"
    t = tasks[0]["id"]
    await write(a, "task.act", id=t, action="claim")
    assert await write(a, "task.report", id=t, quantity=10, expected=409) == "first_required"
    await write(a, "task.report", id=t, quantity=1)
    await write(a, "task.first", id=t, decision="accept", reason="已验证交接首件")
    await write(a, "task.report", id=t, quantity=9)
    for action in ("pass", "release", "ship"):
        await decide(a, b, action, 10)
    doc = next(o for o in (await workspace(a))["orders"] if o["id"] == one)["deliveries"][0]
    for action in ("correct", "return"):
        await write(
            a, "delivery.adjust", id=doc["id"], batchId=b, action=action, quantity=1, reason="客户确认"
        )
    review = await shift(focus="exceptions")
    assert review["totals"]["netReported"] == 10
    assert review["totals"]["netShipped"] == 8
    assert review["totals"]["byAction"]["opening"] == 10
    assert {r["action"] for r in review["rows"]} == {"delivery.correct", "delivery.return"}
    assert (await shift(focus="handover"))["rows"][0]["note"] == "WIP-0001"
    grouped = await shift(focus="orders")
    assert grouped["matched"] == 1
    row = grouped["rows"][0]
    assert (row["orderId"], row["netReported"], row["netShipped"], row["exceptions"]) == (one, 10, 8, 2)
    assert (await shift(orderId=one, focus="shipments"))["matched"] == 3
    assert (await shift(orderId="not-an-order"))["rows"] == []
    assert (
        await write(a, "shift.confirm", **query, paperReports=10, paperShipments=9, expected=422)
        == "shift_reason"
    )
    await write(a, "shift.confirm", **query, paperReports=10, paperShipments=9, note="退货纸单待补")
    await write(a, "shift.confirm", **query, paperReports=10, paperShipments=8)
    signed = (await shift())["history"]
    assert [r["shipmentDifference"] for r in signed] == [0, 1]


async def test_match_shift_to_ten_paper_orders(site):
    """One station, varying quantities, a correction, a remade scrap, a return and a short shipment."""
    _, a = site
    pid = await write(a, "product.save", **PRODUCT)
    sid = await write(a, "station.save", **STATION)
    vid = await publish(a, pid, "A", [dict(name="车外圆", stationId=sid)])
    paper = {f"OUT-{n:02}": (n + 10, n + 10) for n in range(10)}
    body = "订单编号,客户,客户单号,交期,产品编号,数量,备注\n" + "\n".join(
        f"{code},甲厂,PO-{code},2031-05-15,P-01,{qty},机加" for code, (qty, _) in paper.items()
    )
    await write(a, "directory.import", target="orders", csvText=body)
    state = await workspace(a)
    orders = {o["orderNo"]: o for o in state["orders"]}
    day = (await me(a))["workshop"]["businessDate"]
    query = dict(day=day, start="00:00", end="00:00")

    async def shift(**params):
        return await checked(a.post(SHOP + "/operations/reconcile", json={**query, **params}))

    async def machine(batch, qty, adjust=False):
        t = next(t for t in (await workspace(a))["tasks"] if t["batchId"] == batch)
        await write(a, "task.act", id=t["id"], action="claim")
        if adjust:
            await write(a, "task.report", id=t["id"], quantity=qty - 1)
            t = next(t for t in (await workspace(a))["tasks"] if t["batchId"] == batch)
            await write(
                a,
                "task.correct",
                id=t["id"],
                reportId=t["records"][0]["id"],
                quantity=qty - 2,
                reason="登记时多计一件",
            )
            qty = 2
        await write(a, "task.report", id=t["id"], quantity=qty)

    for code, (n, _) in paper.items():
        line = orders[code]["items"][0]["id"]
        b = await write(a, "batch.dispatch", lineId=line, versionId=vid, number="B-" + code, quantity=n)
        await machine(b, n, adjust=code == "OUT-02")
        if code == "OUT-03":
            await decide(a, b, "scrap", 1)
            replacement = await write(
                a, "batch.replace", id=b, quantity=1, number="SUP-03", reason="报废补投"
            )
            await machine(replacement, 1)
            for action in ("pass", "release", "ship"):
                await decide(a, replacement, action, 1)
            n -= 1
        for action in ("pass", "release", "ship"):
            await decide(a, b, action, n)
        if code in ("OUT-04", "OUT-05"):
            doc = next(o for o in (await workspace(a))["orders"] if o["id"] == orders[code]["id"])[
                "deliveries"
            ][0]
            await write(
                a,
                "delivery.adjust",
                id=doc["id"],
                batchId=b,
                action="return" if code == "OUT-04" else "correct",
                quantity=1 if code == "OUT-04" else 2,
                reason="客户签收单",
            )
    paper.update({"OUT-03": (14, 13), "OUT-04": (14, 13), "OUT-05": (15, 13)})
    overview = await shift(focus="orders")
    assert overview["matched"] == 10
    assert {r["order"]: (r["netReported"], r["netShipped"]) for r in overview["rows"]} == paper
    assert overview["totals"]["byAction"]["report.correct"] == 1
    assert overview["totals"]["byAction"]["replacement"] == 1
    assert (overview["totals"]["netReported"], overview["totals"]["netShipped"]) == (146, 142)
    assert (await shift(page=2))["rows"]
    for r in overview["rows"]:
        lines = (await shift(orderId=r["orderId"]))["rows"]
        assert {e["order"] for e in lines} == {r["order"]}
        assert r["events"] == len(lines)
    await write(a, "shift.confirm", **query, paperReports=146, paperShipments=142)
    snapshot = (await shift())["history"][0]
    assert snapshot["reportDifference"] == snapshot["shipmentDifference"] == 0
