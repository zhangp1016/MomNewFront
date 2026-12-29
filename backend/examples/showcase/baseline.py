"""Tidy only the two known, fictional Xingqiao training catalogues.

No password resets, no new memberships, no removal of history. Every order is
addressed by its seed number; even a different seed revision stops the import.
"""

import json
from dataclasses import replace
from hashlib import sha256
from uuid import uuid4

from sqlalchemy import select, text

from minimom.experience import APPLICATION_ID
from minimom.factory.context import Job
from minimom.factory.fields import ensure
from minimom.factory.monitoring import ReviewCase
from minimom.factory.tables import (
    Change,
    Customer,
    Factory,
    MachineChannel,
    MonitorCase,
    Order,
    Product,
    ProductTag,
    Station,
    Workspace,
)

from ..experience.expansion_parts import EXTRA_PARTS
from ..experience.parts import PRODUCTS

MARK = "showcase.install"
DEMO = "星桥精密样板初始化"
# Quoted delivery dates relative to the day of the hand-over.
COMMITMENTS = {
    1001: -2,
    1002: 8,
    1003: 6,
    1004: 7,
    1006: 4,
    1007: 6,
    1008: 2,
    1009: 3,
    1010: 4,
    1011: 1,
    1012: 1,
    1013: 2,
    1014: 1,
    1015: 0,
    1017: 2,
    1018: 3,
    1019: 5,
    1020: 0,
    1023: 1,
    1024: 0,
    1025: -1,
    1026: 2,
    1027: 1,
    1028: 1,
    1029: 3,
    1030: 4,
    1031: 3,
    1032: 1,
    1033: 4,
    1034: 3,
    1035: 6,
    1036: 3,
    1037: 1,
    1038: 7,
    1039: 8,
    1040: 10,
}
NOTES = {
    1008: "原报 15 件，清点更正为 12 件，补完余量后转精镗",
    1009: "更换刀具后复核首件，粗车完成按批转精车",
    1010: "已复核定位面，基准铣完后转铣槽",
    1036: "原工位已报 15 件，转机后补完 9 件，待钻孔",
}
LINES = {
    "B": "自动化安装板",
    "T": "滑动支承",
    "Z": "传动组件",
    "F": "泵组连接",
    "K": "夹紧机构",
    "D": "直线导向",
}
CLIENT = {"远川流体": "YC", "云帆自动化": "YF", "北辰传动": "BC", "青石工装": "QS"}


async def preflight(db, large):
    count = 40 if large else 21
    name = "星桥精密" if large else "星桥精密 · 体验工厂"
    ensure((await db.scalars(select(Factory.name))).all() == [name], "wrong_training_factory")
    ensure(
        await db.scalar(text("PRAGMA application_id")) == (0 if large else APPLICATION_ID),
        "wrong_training_store",
    )
    ensure(
        await db.scalar(select(Factory.name).where(Factory.id == "main")) == name, "wrong_training_factory"
    )
    if await db.scalar(select(Change.id).where(Change.workshop_id == "main", Change.action == MARK)):
        return False
    ensure((await db.get(Workspace, "main")).revision == (844 if large else 474), "training_revision_changed")
    ensure(
        set(await db.scalars(select(Order.number))) == {f"SO-{i + 1001}" for i in range(count)},
        "unexpected_orders",
    )
    ensure(
        set(await db.scalars(select(Product.code)))
        == {p.code for p in (*PRODUCTS, *(EXTRA_PARTS if large else ()))},
        "unexpected_products",
    )
    return True


async def refine(s):
    # No persisted user preferences, layouts or custom assets are touched.
    s.at(0, 0, 21)
    for p in await s.db.scalars(select(Product).where(Product.workshop_id == "main").order_by(Product.code)):
        tags = list(await s.db.scalars(select(ProductTag.name).where(ProductTag.product_id == p.id)))
        if "教学件" not in tags:
            continue
        await s.write(
            "tech",
            "product.save",
            id=p.id,
            code=p.code,
            name=p.name,
            material=p.material,
            drawingNo=p.drawing_no,
            partNo=p.part_no,
            categoryId=p.category_id,
            active=p.active,
            customer=p.customer,
            tags=[LINES[p.code[0]] if t == "教学件" else t for t in tags],
        )
    rows = await s.db.execute(
        select(Order, Customer.name)
        .join(Customer, Order.customer_id == Customer.id)
        .where(Order.workshop_id == "main", Order.number <= "SO-1040")
        .order_by(Order.number)
    )
    for o, customer in rows:
        number = int(o.number[3:])
        ref = f"{CLIENT[customer]}-PO-{o.registered[2:7].replace('-', '')}-{number}"
        if o.delivered or o.cancel_reason:
            # These four seeded orders are closed for interactive editing. Add only
            # missing plan metadata. Keep all dispatches/receipts and actual dates.
            ensure(number in (1005, 1016, 1021, 1022), "training_data_conflict")
            if number == 1022 and o.due < o.registered:
                o.due = o.registered
            o.reference = ref
            o.plan_start = o.registered
            o.forecast = o.plan_end = o.delivered or o.due
            o.planner = s.members["plan"][0].name
            continue
        target = COMMITMENTS[number]
        forecast = {1001: 4, 1003: 8, 1025: 2, 1037: 4}.get(number, target)
        note = NOTES.get(number, o.note)
        if number == 1003 and s.large:
            note = "原工艺已归档，待技术组重新评审后安排试制"
        await s.write(
            "plan",
            "order.update",
            id=o.id,
            reference=ref,
            note=note,
            due=s.day(target),
            planStart=o.registered,
            planEnd=max(o.registered, s.day(target - 1)),
            forecast=s.day(forecast),
        )


async def archive_noise(s):
    """Group only unreviewed, auto-generated overload events from the old offline loop."""
    job = Job(s.db, replace(s.members["admin"][0], name=DEMO), s.apply.space.revision + 1)
    job.require("guard.review")
    rows = await s.db.scalars(
        select(MonitorCase)
        .join(Station, Station.id == MonitorCase.station_id)
        .join(MachineChannel, MachineChannel.id == MonitorCase.channel_id)
        .where(
            MonitorCase.workshop_id == "main",
            MonitorCase.category == "load",
            MonitorCase.state == "open",
            MonitorCase.task_id.is_(None),
            MonitorCase.feedback.is_(None),
            Station.code == "VMC-05",
            MachineChannel.source == "模拟采集 · OPC UA",
            MachineChannel.serial == "VMC-05",
            MachineChannel.station_id == Station.id,
            MachineChannel.asset_id == MonitorCase.asset_id,
        )
    )
    count = 0
    for case in rows:
        sample = case.evidence.get("sample", {})
        alert = sample.get("incident", {})
        if (
            case.events
            or case.evidence.get("source") != "模拟采集 · OPC UA"
            or not sample.get("mapping", "").startswith("sim-opcua-")
            or alert.get("policy") != "LAB-OVERLOAD-02"
            or alert.get("source") != "模拟信号分析"
            or not case.event_ref
            or alert.get("ref") != case.event_ref
        ):
            continue
        for action, note in (
            ("request", "旧版样板周期信号清理，核对模拟来源与触发规则"),
            ("verify", "已核对模拟器 LAB-OVERLOAD-02 循环样本，仅用于演示，无实机核验"),
            ("close", "样板初始化批量归档，保留采样证据"),
        ):
            await ReviewCase(
                kind="guard.act",
                id=case.id,
                action=action,
                note=note,
                finding="other" if action == "verify" else None,
            ).execute(job)
        count += 1
    return count


async def receipt(s, archived):
    s.apply.space.revision += 1
    nonce = uuid4().hex
    record = {"edition": 1, "factory": "main", "expanded": s.large, "date": s.day(0), "noise": archived}
    summary = "星桥精密 · 新增 8 种零件、24 张订单，补齐旧单计划"
    if s.large:
        summary += f"，SO-1022 示例交期纠正至登记日，归档 {archived} 条循环模拟负载事件"
    s.db.add(
        Change(
            workshop_id="main",
            revision=s.apply.space.revision,
            nonce=nonce,
            fingerprint=sha256(json.dumps(record, sort_keys=True).encode()).hexdigest(),
            actor_id=s.members["admin"][0].person_id,
            actor_name=DEMO,
            action=MARK,
            entity_id="main",
            description=summary,
            request_id="setup-" + nonce,
        )
    )
    await s.db.flush()
