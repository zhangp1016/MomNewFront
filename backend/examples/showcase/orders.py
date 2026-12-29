"""Run the two cells through an order book, maintaining occupied fixtures and handoffs."""

import base64

from sqlalchemy import select

from minimom.factory.fields import ensure
from minimom.factory.tables import Batch, Task

from ..experience.kit import open_kit
from .operations import EQUIPMENT, Workshop, inspection_plan
from .parts import INCOMING, SIGNOFF
from .routing import KIT, listing

# Customer orders are grouped by incoming date, not by identical shop-floor state.
# Dates are offsets in the factory's time zone. No order is loaded from a real customer.
BOOK = (
    (1041, (("H-701", 10),), -2, "首套回转台验证批，附轴承孔尺寸记录及发货清单"),
    (1042, (("H-702", 36),), 2, "铜套分两车交付，首车 24 件，余量按客户窗口发运"),
    (1043, (("E-703", 8),), -1, "泵组改造试装，交付前复核槽深与端面外观"),
    (1044, (("T-704", 24),), -1, "移载线备件，按左右线各 12 件分箱"),
    (1045, (("B-705", 10),), 1, "侧壁复核后随滚轮配套交付，止口面加隔垫"),
    (1046, (("Y-706", 12),), 0, "泵组油路改造，油口封堵后随箱交检"),
    (1047, (("J-707", 8),), 2, "双耳座销孔分组复检，留意返修件配对"),
    (1048, (("P-708", 6),), 0, "试模线托盘，合格后等待客户提货"),
    (1049, (("H-701", 16), ("H-702", 32)), 8, "每套一座两套筒，两种零件分别派工，同箱交付"),
    (1050, (("E-703", 18),), 4, "密封面待复核，隔离件保留独立包装"),
    (1051, (("T-704", 60),), 5, "移载线二期，分 24 件和 36 件两批，首批优先发运"),
    (1052, (("B-705", 16),), 1, "驱动段首车 10 件先发，尾数 6 件按原单补齐"),
    (1053, (("P-708", 8),), 1, "托盘两腔分别测深，提交实测结果后放行"),
    (1054, (("Y-706", 16),), 3, "阀块双油口复测，首件获准后再继续余量"),
    (1055, (("H-701", 18),), 2, "回转台二期，车削与钻铣交接时逐盘点数"),
    (1056, (("E-703", 20),), 1, "售后加急泵盖，密封槽首件确认后转序"),
    (1057, (("J-707", 12),), 4, "摆臂线扩产，按六套成对交货"),
    (1058, (("H-702", 14),), 3, "备件补库，车削完工后由铣削车间接收钻孔"),
    (1059, (("P-708", 20),), 9, "二期扩产，先备料 14 件，余 6 件待铝板到货"),
    (1060, (("Y-706", 10),), 1, "油口配合面已复验，待质量放行"),
    (1061, (("E-703", 8), ("Y-706", 8)), 10, "计量泵试装套件，端盖和阀块各八件"),
    (1062, (("J-707", 24), ("P-708", 12)), 14, "两只铰座配一块托盘，按工装号分别包装"),
    (1063, (("T-704", 32), ("B-705", 8)), 12, "输送段维修，每套一座四轮，保留分批交付记录"),
    (1064, (("H-701", 6),), 7, "回转台维修备件，先确认 2 件小批后再投余量"),
)


class Scenarios(Workshop):
    async def current(self, num, state, done):
        task = (
            await self.db.scalars(
                select(Task)
                .join(Batch, Task.batch_id == Batch.id)
                .where(Batch.number == f"MO-{num}-01", Task.sequence == 0, Task.workshop_id == "main")
            )
        ).one()
        ensure(task.state == state and task.done == done, "training_data_conflict")
        return task

    async def service(self, code, kind, note, **fields):
        await self.write(
            "admin",
            "device.service",
            stationId=self.stations[code],
            assetId=self.equipment[code],
            category=kind,
            note=note,
            **fields,
        )

    async def previous_shift(self):
        # Finish existing operations through their original operators. The
        # correction, the initial pause and the first-off submission remain visible.
        self.at(-5, 7, 40)
        task = await self.current(1009, "running", 1)
        await self.write(
            "qa",
            "task.first",
            id=task.id,
            decision="accept",
            reason="粗车外圆余量符合工序卡，首件通过",
            measurements=[
                dict(
                    feature="粗车轴颈外径",
                    unit="mm",
                    lower="22.50",
                    upper="22.70",
                    value="22.61",
                    gaugeId=self.gauges["QC-01", "外径千分尺"],
                )
            ],
        )
        self.later(26)
        await self.write(
            "turn",
            "task.report",
            id=(await self.current(1008, "running", 12)).id,
            quantity=8,
            note="按更正后结存完成余 8 件，转精镗",
        )
        self.later(10)
        await self.service("VMC-02", "repair", "重新找正平口钳，复核定位面和夹紧状态，试件尺寸正常")
        task2 = await self.current(1010, "blocked", 6)
        await self.write(
            "mill", "task.act", id=task2.id, action="resume", note="定位面复核完成，恢复剩余 14 件"
        )
        self.later(47)
        await self.write("turn", "task.report", id=task.id, quantity=23, note="首件确认后完成本批，转精车")
        self.later(8)
        await self.write(
            "mill", "task.report", id=task2.id, quantity=14, note="按修正后的定位面铣完余量，转铣槽"
        )

    async def changeover(self):
        if not self.large:
            return
        task = await self.current(1036, "blocked", 15)
        await self.service("VMC-01", "check", "复核转机批次 MO-1036-01 的夹具和 A.2 工序文件")
        await self.write(
            "admin", "task.act", id=task.id, action="resume", note="核对装夹与转机程序后继续剩余 9 件"
        )
        self.later(40)
        await self.write(
            "admin", "task.report", id=task.id, quantity=9, note="转机后余量完成，随批附原 15 件记录"
        )

    async def incoming(self, start, end):
        for num, items, due, note in BOOK:
            if start <= num <= end:
                self.later(7)
                await self.place(num, items, due, note, forecast=11 if num == 1059 else None)

    async def ship(self, lot, number, n):
        self.later(6)
        await self.write(
            "plan",
            "delivery.create",
            number=f"DN-{number}",
            lineId=lot.line,
            quantity=n,
            drawing=lot.part.drawing,
            note=lot.part.handling,
        )

    async def review_queue(self):
        # A received change remains in the inbox. Do not bind it to the A drawing
        # or let draft program files supersede any signed issue.
        p = INCOMING
        files = open_kit(KIT.with_name("incoming.zip"), parts=(p,), program_listing=listing)
        _, name, data = files[p.key]["drawing"]
        await self.write(
            "plan",
            "drawing.upload",
            customer=p.customer,
            drawingNo=p.ref,
            version=p.drawing,
            name=name,
            content=base64.b64encode(data).decode("ascii"),
            note="新批 SO-1063 拟改用 B 版，四处调节槽由 11 加宽到 13。先核对在途 A 版尾数 6 件。",
        )
        self.later(20)
        p = SIGNOFF
        base = self.parts[p.code]
        self.files.update(
            open_kit(KIT.with_name("signoff.zip"), parts=(p,), process_only=True, program_listing=listing)
        )
        reuse = {k: self.docs[base.key][k] for k in ("drawing", "image", "model")}
        tooling = {stage: [self.specs[ref] for ref in refs] for stage, refs in EQUIPMENT[p.code].items()}
        plan = inspection_plan(p)
        next(item for item in plan["checks"] if item["feature"] == "腔深")["samples"] = 3
        await self.edition(p, retained=reuse, inspection=plan, tooling=tooling, requires_sign=True)

    async def night_shift(self):
        # A stable, playable hand-over. No automatic reporting by the simulator.
        for minute, number, seq, idx, operator, before, qty, note in (
            (3, 1051, 2, 0, "turn", 16, 4, "第二盘满 20 件，挡边保护后分盘"),
            (7, 1032, 1, 1, "admin", 7, 3, "复核分度孔和端面，第二盘 3 件"),
            (10, 1055, 1, 1, "mill", 8, 2, "按芯轴定位，复测两件沉孔深度"),
            (13, 1033, 1, 0, "admin", 2, 6, "滚轮支承轴换盘，复核台阶余量"),
            (16, 1056, 1, 0, "turn", 6, 3, "复查环槽外观及槽深，密封面加隔垫"),
            (20, 1057, 1, 0, "mill", 3, 2, "检查双耳内距，成对标识"),
        ):
            if not self.large and number < 1041:
                continue
            self.at(0, 0, minute)
            row = (
                await self.db.scalars(
                    select(Task)
                    .join(Batch, Task.batch_id == Batch.id)
                    .where(
                        Batch.number == f"MO-{number}-{seq:02}",
                        Task.sequence == idx,
                        Task.workshop_id == "main",
                    )
                )
            ).one()
            ensure(row.state == "running" and row.done == before, "training_data_conflict")
            await self.write(operator, "task.report", id=row.id, quantity=qty, note=note)

    async def completed(self, num, code, n, *, shipped=0, program=None, release=True):
        lot = await self.finish(await self.dispatch(num, code, n), program=program)
        await self.accept(lot, release=release)
        if shipped:
            await self.ship(lot, num, shipped)
        return lot

    async def schedule(self):
        await self.previous_shift()
        await self.incoming(1041, 1048)
        await self.completed(1041, "H-701", 10, shipped=10, program="matched")
        await self.completed(1042, "H-702", 36, shipped=24)
        self.at(-4, 7, 45)
        await self.incoming(1049, 1053)
        await self.completed(1043, "E-703", 8, shipped=8, program="matched")
        await self.completed(1044, "T-704", 24, shipped=24)
        await self.completed(1046, "Y-706", 12, shipped=12)
        lot = await self.finish(await self.dispatch(1050, "E-703", 18))
        await self.accept(lot, release=False)
        await self.write(
            "qa",
            "batch.decide",
            id=lot.batch,
            action="freeze",
            quantity=2,
            note="隔离两件密封面轻微划痕，等待客户外观判定",
        )
        await self.release(lot, 16)
        self.at(-3, 10, 20)
        await self.changeover()
        await self.incoming(1054, 1058)
        await self.completed(1045, "B-705", 10, shipped=10)
        lot = await self.finish(await self.dispatch(1047, "J-707", 8), program="matched")
        await self.accept(lot, 7, release=False)
        await self.write(
            "qa",
            "batch.decide",
            id=lot.batch,
            action="rework",
            quantity=1,
            measurements=self.readings(lot, fault="销孔 Ø"),
            reworkTaskId=lot.tasks[1],
            note="一件销孔偏小，退回侧镗工序并单独复检",
        )
        await self.release(lot, 7)
        await self.completed(1048, "P-708", 6)
        await self.completed(1051, "T-704", 24, shipped=24)
        self.at(-2, 7, 40)
        await self.incoming(1059, 1064)
        await self.completed(1052, "B-705", 16, shipped=10)
        await self.completed(1060, "Y-706", 10, release=False)
        await self.finish(await self.dispatch(1053, "P-708", 8))
        await self.finish(await self.dispatch(1058, "H-702", 14), until=1)
        await self.dispatch(1049, "H-702", 32)
        await self.dispatch(1059, "P-708", 20)
        self.at(-2, 16, 25)
        await self.review_queue()
        self.at(-1, 8, 5)
        await self.service("TC-01", "check", "交班复查卡盘夹紧、尾座与润滑状态，记录正常")
        await self.service("TC-02", "service", "清理排屑槽，主轴润滑复核完成", nextDue=self.day(28))
        await self.service("VMC-03", "check", "核对芯轴、垫高和沉孔刀具编号")
        if self.large:
            await self.service(
                "VMC-05", "plan", "检查刀片、过滤器与回传程序差异，核验后再恢复", nextDue=self.day(1)
            )
        self.at(-1, 18, 10)
        lot = await self.finish(await self.dispatch(1055, "H-701", 18), until=1, program="matched")
        await self.process(lot, 1, done=8, program="received")
        await self.dispatch(1064, "H-701", 2)
        self.at(-1, 20, 20)
        await self.process(
            await self.dispatch(1054, "Y-706", 16), 0, done=1, recheck=True, program="received"
        )
        await self.process(await self.dispatch(1051, "T-704", 36, 2), 0, done=16, program="received")
        self.at(-1, 22, 10)
        await self.process(await self.dispatch(1056, "E-703", 20), 0, done=6, program="received")
        self.at(-1, 23, 34)
        await self.process(await self.dispatch(1057, "J-707", 12), 0, done=3, program="received")
        await self.night_shift()
