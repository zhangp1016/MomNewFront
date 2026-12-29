"""Business scenarios for the optional second set of training parts."""

from base64 import b64encode

from .orders import Scenarios


class Supplement(Scenarios):
    async def prepare_program(self, lot, stage, status):
        station = lot.part.stations[stage]
        key = f"nc{stage + 1}"
        issue = await self.write(
            "tech",
            "program.issue",
            taskId=lot.tasks[stage],
            assetId=self.equipment[station],
            fileId=self.docs[lot.part.key][key],
            validHours=168,
        )
        if status == "prepared":
            return
        await self.write("tech", "program.take", id=issue)
        if status == "retrieved":
            return
        await self.write(
            "admin", "program.act", id=issue, action="receive", note="体验工单，人工核对文件清单"
        )
        if status == "received":
            return
        _, name, data = self.files[lot.part.key][key]
        if status == "different":
            # Change only a comment. Preserve M30, the training warning and all commented lines.
            data = data.replace(b"(COMMENTED LISTING", b"(REVIEW COPY - COMMENTED LISTING", 1)
        await self.write(
            "admin",
            "program.return",
            id=issue,
            name="CHECK-" + name,
            version="R1",
            content=b64encode(data).decode("ascii"),
        )

    async def quality_orders(self):
        for num, code, count, days, note, shipped in [
            (1022, "Z-103", 28, -2, "滚轮总成配套，首批已全部交付", 28),
            (1023, "T-203", 36, 2, "首车交付 24 件，余量待客户提货", 24),
            (1024, "F-303", 12, 1, "已完成跨车间加工和终检放行，待装箱", 0),
        ]:
            lot = await self.complete(await self.lot(num, code, count, days, note))
            await self.check(lot)
            await self.check(lot, "release")
            if shipped:
                await self.send(lot, num, shipped)

        lot = await self.complete(await self.lot(1025, "K-603", 20, -1, "槽宽复核，按件分流并补投"))
        await self.check(lot, "pass", 17)
        await self.check(lot, "rework", 2, "槽宽偏小，退回长圆槽工序", reworkTaskId=lot.tasks[1])
        await self.check(lot, "scrap", 1, "槽宽超上限，无法修复")
        await self.check(lot, "release", 17)
        await self.write(
            "plan",
            "batch.replace",
            id=lot.batch,
            quantity=1,
            number="MO-1025-02",
            reason="补足报废数量",
        )
        held = await self.complete(await self.lot(1026, "D-503", 18, 2, "装箱前隔离 3 件复核导向面"))
        await self.check(held)
        await self.check(held, "freeze", 3, "导向面擦痕，等待质量复判")
        await self.complete(await self.lot(1027, "B-403", 24, 0, "终检已完成，待录入孔距结果"))
        passed = await self.complete(await self.lot(1028, "T-203", 25, 1, "检验合格，待质量放行"))
        await self.check(passed)

    async def floor_orders(self):
        await self.complete(await self.lot(1029, "F-303", 14, 3, "车削已完工，等待铣削车间接收"), 1)
        await self.complete(await self.lot(1030, "B-403", 10, 4, "外形完工，等待钻孔"), 1)
        await self.complete(await self.lot(1031, "Z-103", 15, 2, "粗车已完成，等待精车轴颈"), 1)
        # Finish the turning stage before leaving an open job at that station.
        transfer = await self.complete(await self.lot(1032, "F-303", 16, 0, "铣削已接收，分度钻孔中"), 1)
        who, task = await self.start(transfer, 1)
        await self.prepare_program(transfer, 1, "received")
        await self.write(who, "task.report", id=task, quantity=7, note="首盘孔系已复核")
        for num, code, count, done, days, status, note in [
            (1033, "Z-103", 40, 2, 1, "matched", "首批滚轮支承轴，已核对回传程序"),
            (1034, "T-203", 30, 1, 0, "retrieved", "首件送检，请复核肩长和孔径"),
            (1035, "F-303", 20, 0, 5, "prepared", "新批待领，已准备车削程序"),
            (1036, "B-403", 24, 15, 1, "matched", "分盘报工，基准和外形加工中"),
            (1037, "D-503", 12, 4, -1, "different", "停工核查刀片，回传文件有备注差异"),
        ]:
            lot = await self.lot(num, code, count, days, note, first=num == 1034)
            await self.prepare_program(lot, 0, status)
            if not done:
                continue
            who, task = await self.start(lot, 0)
            await self.write(who, "task.report", id=task, quantity=done, note=note)
            if num == 1037:
                await self.write(
                    who, "task.act", id=task, action="block", note="加工面出现刀纹，等待核对刀片和程序"
                )
                await self.write(
                    "admin",
                    "guard.report",
                    stationId=self.stations["VMC-05"],
                    taskId=task,
                    category="chipping",
                    note="现场复核样例，T05 刀片疑似崩刃，已隔离本盘工件",
                )
        await self.lot(1038, "K-603", 50, 6, "分两批排产，先投 20 件", allocation=20)
        await self.order(1039, "B-403", 28, 8, "底板与止推轴套配套，一单两种零件", extra=("T-203", 28))
        await self.order(1040, "K-603", 32, 10, "备用张紧机构，待排产")

    async def upkeep(self):
        for code, category, note, due, tool in [
            ("TC-03", "check", "班前点检完成，卡盘、尾座及润滑正常", None, None),
            ("TC-03", "replace", "已更换粗车刀片，首件尺寸复核通过", None, "T0101"),
            ("TC-03", "plan", "清洁卡盘并复核夹紧状态", 3, None),
            ("TC-04", "service", "导轨润滑检查完成，安排下一次保养", 30, None),
            ("TC-05", "check", "核对镗刀伸出量和夹具清洁情况", None, None),
            ("VMC-04", "replace", "更换面铣刀片，已检查端面跳动", None, "T05"),
            ("VMC-04", "service", "清理排屑器并补充导轨润滑油", 14, None),
            ("VMC-05", "plan", "检查冷却液过滤和液位传感器", 0, None),
            ("VMC-06", "repair", "修复冲屑喷嘴渗漏，点检通过", None, None),
            ("VMC-06", "plan", "复查冲屑管路与主轴锥孔", 6, None),
        ]:
            await self.write(
                "admin",
                "device.service",
                stationId=self.stations[code],
                assetId=self.equipment[code],
                category=category,
                note=note,
                tool=tool,
                nextDue=self.day(due) if due is not None else None,
            )

    async def run(self):
        await self.quality_orders()
        await self.floor_orders()
        await self.upkeep()
