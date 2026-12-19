"""Walk real order, transfer, report, inspection and delivery state transitions."""

from dataclasses import dataclass

from .factory import Factory, find
from .parts import PREVIOUS, PRODUCTS, Part


@dataclass
class Lot:
    part: Part
    line: str
    batch: str
    tasks: list
    count: int


class Scenarios(Factory):
    async def order(self, num, code, quantity, days, note, extra=None):
        p = self.parts[code]
        lines = [dict(productId=self.products[code], quantity=quantity)]
        if extra:
            other, count = extra
            lines.append(dict(productId=self.products[other], quantity=count))
        oid = await self.write(
            "plan",
            "order.create",
            number=f"SO-{num}",
            customer=p.customer,
            due=self.day(days),
            note=note,
            items=lines,
        )
        self.orders[num] = oid
        row = find((await self.read())["orders"], oid)
        return row["items"][0]["id"]

    async def lot(self, num, code, n, days, note, *, first=False, allocation=None, revision=None):
        p = revision or self.parts[code]
        line = await self.order(num, code, n, days, note)
        count = allocation or n
        bid = await self.write(
            "plan",
            "batch.dispatch",
            versionId=self.versions[p.key],
            lineId=line,
            number=f"MO-{num}-01",
            quantity=count,
            firstArticle=first,
        )
        return await self.load_lot(p, line, bid, count)

    async def load_lot(self, p, line, bid, count):
        tasks = [t for t in (await self.read())["tasks"] if t["batchId"] == bid]
        return Lot(
            p,
            line,
            bid,
            [
                next(t["id"] for t in tasks if t["name"] == step)
                for step in p.names
                if any(t["name"] == step for t in tasks)
            ],
            count,
        )

    async def start(self, lot, index, stock=None):
        station = lot.part.stations[index]
        actor = "turn" if station.startswith("TC") else "mill" if station.startswith("VMC") else "qa"
        task = lot.tasks[index]
        fields = {"received": lot.count} if index == 1 and lot.part.pcd else {}
        await self.write(actor, "task.act", id=task, action="claim", **fields)
        if index == 0:
            await self.write(
                actor,
                "task.use",
                id=task,
                assetId=self.stock[lot.part.code],
                quantity=stock or lot.count,
                note="按毛坯批号领料",
            )
        return actor, task

    async def complete(self, lot, length=3):
        offset = 3 - len(lot.tasks)
        for i, t in enumerate(lot.tasks[:length]):
            if offset == 0:
                actor, _ = await self.start(lot, i)
            else:
                actor = "qa" if i + offset == 2 else "mill"
                await self.write(actor, "task.act", id=t, action="claim")
            await self.write(
                actor,
                "task.report",
                id=t,
                quantity=lot.count,
                note="复检，核对返工尺寸" if offset and actor == "qa" else "按本批图版完工",
            )
        return lot

    async def check(self, lot, action="pass", count=None, note="", **kw):
        if action in {"pass", "rework", "scrap"}:
            readings = []
            for title, n, t, tool in lot.part.features:
                if action != "pass" and not title.startswith(("通孔", "长圆槽宽")):
                    continue
                val = n + t * (0.2 if action == "pass" else -1.6 if action == "rework" else 2.4)
                readings.append(
                    dict(
                        feature=title,
                        value=f"{val:.3f}",
                        unit="mm",
                        lower=f"{n - t:.3f}",
                        upper=f"{n + t:.3f}",
                        gaugeId=self.gauges[lot.part.stations[-1], tool],
                    )
                )
            kw["measurements"] = readings
        await self.write(
            "qa",
            "batch.decide",
            id=lot.batch,
            action=action,
            quantity=count or lot.count,
            note=note or ("抽取代表件记录尺寸，逐件检查合格" if action == "pass" else "核对图版和终检记录"),
            **kw,
        )

    async def send(self, lot, num, n=None):
        return await self.write(
            "plan",
            "delivery.create",
            lineId=lot.line,
            number=f"DN-{num}",
            drawing=lot.part.drawing,
            quantity=n or lot.count,
            note="出库复核完成",
        )

    async def prepare(self):
        await self.directory()
        await self.assets()
        await self.catalogue()
        await self.edition(PREVIOUS)
        old = await self.lot(
            1001, "F-301", 8, 3, "原图 Ø7，客户更改安装孔，旧批次等待技术评审", revision=PREVIOUS
        )
        for p in PRODUCTS:
            await self.edition(p)
        await self.write(
            "plan",
            "batch.technical",
            id=old.batch,
            action="hold",
            note="A 版已派工，核对 Ø7 改 Ø9 的适用范围",
        )

    async def planning(self):
        await self.write(
            "admin",
            "order.draft",
            number="SO-0999",
            customer=self.parts["Z-101"].customer,
            note="阶梯轴追加试样，待确认交期",
            items=[dict(productId=self.products["Z-101"], quantity=6)],
        )
        await self.write(
            "plan",
            "order.draft",
            number="SO-1000",
            customer=self.parts["D-502"].customer,
            note="客户待确认首批数量",
            items=[dict(productId=self.products["D-502"])],
        )
        await self.order(1002, "T-202", 40, 10, "试制批，工艺仍在编制")
        await self.order(1003, "B-402", 25, 7, "工艺已提交，待审核发布")
        await self.order(1004, "Z-101", 32, 5, "同一客户两种轴，按图号分别派工", extra=("Z-102", 16))
        await self.lot(1005, "D-501", 5, 6, "客户取消样件")
        await self.write(
            "plan", "order.adjust", id=self.orders[1005], action="cancel", reason="客户取消未开工批次"
        )
        recovered = await self.lot(1006, "K-601", 50, 3, "原计划 50 件，现分批采购")
        await self.write(
            "plan",
            "order.adjust",
            id=self.orders[1006],
            action="withdraw",
            batchId=recovered.batch,
            reason="采购数量减少，撤回未开工批次",
        )
        await self.write(
            "plan",
            "order.adjust",
            id=self.orders[1006],
            action="quantity",
            lineId=recovered.line,
            quantity=30,
            reason="按变更通知调整为 30 件",
        )
        await self.lot(1007, "B-401", 48, 5, "分批排产，首批 20 件", allocation=20)

    async def quality(self):
        await self.complete(await self.lot(1012, "D-502", 16, 0, "终检已报工，待录入槽宽、槽深等检验结果"))
        frozen = await self.complete(await self.lot(1013, "K-601", 12, -1, "4 件待复核表面状态，隔离存放"))
        await self.check(frozen)
        await self.check(frozen, "freeze", 4, "客户要求复核压紧面划痕")
        passed = await self.complete(await self.lot(1014, "T-201", 30, 1, "终检合格，待签字放行"))
        await self.check(passed)
        ready = await self.complete(await self.lot(1015, "Z-102", 16, 0, "已齐套，等待填写交付单"))
        await self.check(ready)
        await self.check(ready, "release")
        for num, p, n, why in [
            (1016, "F-302", 17, "跨车间通单，备料后余料退库"),
            (1017, "K-602", 18, "到货后退回 2 件复检"),
            (1020, "K-601", 14, "出库前核数，少装 1 件"),
        ]:
            lot = await self.lot(num, p, n, 0, why)
            if num == 1016:
                who, t = await self.start(lot, 0, 20)
                await self.write(who, "task.report", id=t, quantity=17)
                used = find((await self.read())["tasks"], t)["uses"][0]["id"]
                await self.write(
                    who, "task.refund", id=t, usageId=used, quantity=3, reason="完工清点，退回未使用毛坯"
                )
                for idx in (1, 2):
                    who, t = await self.start(lot, idx)
                    await self.write(who, "task.report", id=t, quantity=n)
            else:
                await self.complete(lot)
            await self.check(lot)
            await self.check(lot, "release")
            doc = await self.send(lot, num)
            if num != 1016:
                await self.write(
                    "plan",
                    "delivery.adjust",
                    id=doc,
                    batchId=lot.batch,
                    action="return" if num == 1017 else "correct",
                    quantity=2 if num == 1017 else 1,
                    reason=why,
                )

    async def split(self, num, finish):
        lot = await self.complete(
            await self.lot(
                num,
                "B-401",
                20,
                1 if not finish else 0,
                "17 件直通、2 件返工、1 件报废补投" + ("，复检后已交清" if finish else "，其余 3 件待交"),
            )
        )
        await self.check(lot, "pass", 17)
        await self.check(lot, "rework", 2, "孔径偏小，返回钻安装孔工序", reworkTaskId=lot.tasks[1])
        await self.check(lot, "scrap", 1, "孔径超上限，复核后报废")
        await self.check(lot, "release", 17)
        await self.send(lot, num, 17)
        replacement = await self.write(
            "plan", "batch.replace", id=lot.batch, quantity=1, number=f"MO-{num}-02", reason="按报废数量补投"
        )
        if finish:
            state = await self.read()
            line = find(state["orders"], self.orders[num])["items"][0]
            rw = next(row["id"] for row in line["batches"] if row["purpose"] == "rework")
            for bid, count in [(rw, 2), (replacement, 1)]:
                sub = await self.load_lot(lot.part, lot.line, bid, count)
                await self.complete(sub)
                await self.check(sub)
                await self.check(sub, "release")
            await self.write(
                "plan",
                "delivery.create",
                lineId=lot.line,
                drawing="A",
                number=f"DN-{num}-2",
                quantity=3,
                note="返工复检及补投合格，尾数齐套发出",
            )

    async def floor(self):
        await self.complete(await self.lot(1011, "F-301", 24, 0, "B 版四孔 Ø9，车削完工，待铣削接收"), 1)
        prepared = await self.lot(1019, "D-502", 15, 4, "核对工位和程序指纹，等待领用首序清单")
        await self.write(
            "tech",
            "program.issue",
            taskId=prepared.tasks[0],
            assetId=self.equipment["VMC-01"],
            fileId=self.docs[prepared.part.key]["nc1"],
            validHours=168,
        )
        running = await self.lot(1008, "T-201", 20, 2, "部分完工，原报 15 件，清点后更正为 12 件")
        who, t = await self.start(running, 0)
        await self.write(who, "task.report", id=t, quantity=15)
        report = next(
            r["id"] for r in find((await self.read())["tasks"], t)["records"] if r["kind"] == "report"
        )
        await self.write(
            who, "task.correct", id=t, reportId=report, quantity=12, reason="在制筐内另 3 件尚未完工"
        )
        first = await self.lot(1009, "Z-101", 24, 1, "换刀后首件，等待检验员确认", first=True)
        who, t = await self.start(first, 0)
        await self.write(who, "task.report", id=t, quantity=1, note="首件送检，请核对轴颈尺寸")
        paused = await self.lot(1010, "D-501", 20, -2, "夹具复核后恢复加工")
        who, t = await self.start(paused, 0)
        await self.write(who, "task.report", id=t, quantity=6)
        await self.write(who, "task.act", id=t, action="block", note="定位面夹紧不稳，等待复核平口钳")

    async def run(self):
        await self.prepare()
        await self.planning()
        await self.quality()
        await self.split(1021, True)
        await self.split(1018, False)
        await self.floor()
