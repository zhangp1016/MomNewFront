"""Run the same validated workshop commands as the application, on an offline training copy."""

from dataclasses import replace
from datetime import datetime, time, timedelta
from types import SimpleNamespace
from unittest.mock import patch
from zoneinfo import ZoneInfo

from sqlalchemy import select

from minimom.factory.access import resolve
from minimom.factory.fields import ensure
from minimom.factory.files import allowed_files
from minimom.factory.tables import (
    Account,
    Area,
    Asset,
    Batch,
    Line,
    ProductCategory,
    Resource,
    Station,
    Task,
    Version,
)
from minimom.identity.tables import Membership, Person

from ..experience.expand import Expansion
from ..experience.factory import GAUGES
from ..experience.orders import Lot
from .library import TOOLS, read_models
from .parts import BY_CODE, PARTS
from .routing import bundle

# Operation numbers are one-based in the documentation and zero-based in tasks.
EQUIPMENT = {
    "H-701": {1: ("FC-01",), 2: ("FC-02", "TA-03")},
    "H-702": {1: ("FC-01",)},
    "E-703": {1: ("FC-01",)},
    "T-704": {2: ("FC-01", "TA-01")},
    "B-705": {1: ("TA-02",), 2: ("FC-03",)},
    "Y-706": {1: ("FC-03",), 2: ("TA-03",)},
    "J-707": {1: ("FC-03", "TA-02")},
    "P-708": {1: ("TA-02", "TA-03")},
}
# Limit online entry to the critical dimensions. The complete report uses the drawing and QC card.
CONTROL = {
    "H-701": ("中心通孔 Ø", "分度圆 Ø", "沉孔深"),
    "H-702": ("中心通孔 Ø", "外圆 2 · Ø", "分度圆 Ø"),
    "E-703": ("环槽深", "环槽内径 Ø", "分度圆 Ø"),
    "T-704": ("中心通孔 Ø", "外圆 2 · Ø", "第 2 段轴向长"),
    "B-705": ("止口 Ø", "长圆槽宽", "纵向槽距"),
    "Y-706": ("油口 Ø", "油口中心距", "沉孔深"),
    "J-707": ("耳内距", "销孔 Ø", "孔中心高"),
    "P-708": ("总高", "腔深", "型腔中心距"),
}


def inspection_plan(p):
    rules = []
    for i, name in enumerate(CONTROL[p.code]):
        _, nominal, tol, _ = next(x for x in p.features if x[0] == name)
        dual = i == 0 and p.code in ("H-701", "E-703", "Y-706", "J-707")
        rules.append(
            dict(
                feature=name,
                stage="both" if dual else "final",
                unit="mm",
                lower=f"{nominal - tol:.3f}",
                upper=f"{nominal + tol:.3f}",
                samples=2 if i == 0 and p.code in ("E-703", "P-708") else 1,
                gauge=True,
            )
        )
    return dict(checks=rules, independent=p.code in ("H-701", "E-703", "Y-706", "J-707"))


class Workshop(Expansion):
    def __init__(self, db, large):
        super().__init__(db, bundle())
        self.large = large
        self.parts = BY_CODE
        self.specs = {}
        self.area_at = {}
        self.models = {}
        self.lines = {}
        self.serial = 0

    async def setup(self):
        await super().setup()
        self.apply.label = "星桥精密样板"
        self.zone = ZoneInfo(self.apply.actor.timezone)
        self.end = datetime.now(self.zone).replace(microsecond=0)
        self.at(-6, 7, 5)
        for role, (actor, member, scope) in self.members.items():
            person = await self.db.get(Person, member.person_id)
            self.members[role] = (replace(actor, name=person.name), member, scope)
        for login, prefix in [("turn", "A01"), ("mill", "A02")]:
            person, member = (
                await self.db.execute(
                    select(Person, Membership)
                    .select_from(Account)
                    .join(Membership, Account.membership_id == Membership.id)
                    .join(Person, Membership.person_id == Person.id)
                    .where(
                        Account.workshop_id == "main",
                        Account.login == login,
                        Person.active,
                        Membership.active,
                    )
                )
            ).one()
            area = await self.db.scalar(select(Area.id).where(Area.code == prefix, Area.factory_id == "main"))
            scope = await resolve(self.db, member, area)
            ensure(
                "operator" in scope.roles and scope.stations and not scope.factory_wide,
                "training_accounts_required",
            )
            actor = replace(
                self.members["admin"][0],
                person_id=person.id,
                name=person.name,
                area_id=area,
                areas=scope.areas,
                area_full=scope.area_full,
                roles=scope.roles,
                grants=scope.grants,
                stations=scope.stations,
                factory_wide=scope.factory_wide,
            )
            self.members[login] = (actor, member, scope)
        for station in await self.db.scalars(
            select(Station).where(Station.workshop_id == "main", Station.active)
        ):
            self.stations[station.code] = station.id
            self.area_at[station.code] = station.area_id
        self.specs = {
            r.code: r.id
            for r in await self.db.scalars(select(Resource).where(Resource.workshop_id == "main"))
        }
        self.assets = {
            a.code: a.id for a in await self.db.scalars(select(Asset).where(Asset.workshop_id == "main"))
        }
        for code in self.stations:
            if "EQ-" + code in self.assets:
                self.equipment[code] = self.assets["EQ-" + code]
        for tool, code in GAUGES.items():
            for i in (1, 2):
                self.gauges[f"QC-0{i}", tool] = self.assets[f"G-{code}-{i}"]

    def at(self, days, hour, minute=0):
        self.cursor = datetime.combine(self.today + timedelta(days=days), time(hour, minute), self.zone)

    def later(self, minutes):
        self.cursor += timedelta(minutes=minutes)

    async def write(self, actor, kind, **params):
        # Simulated business time is process-local, never part of the server.
        # Only commands creating the new demonstration history use this clock.
        principal, member, scope = self.members[actor]
        stamp = min(self.end, self.cursor)
        self.cursor += timedelta(seconds=24)
        self.apply.actor = replace(
            principal,
            business_date=stamp.date().isoformat(),
            files=await allowed_files(self.db, member, scope),
        )
        with patch("minimom.identity.tables.time", SimpleNamespace(time=stamp.timestamp)):
            try:
                return await self.apply(kind, **params)
            except Exception:
                print(
                    "Failed training command",
                    self.apply.space.revision,
                    actor,
                    kind,
                    params.get("action"),
                    stamp,
                )
                raise

    async def catalogue(self):
        self.assets["FC-03-02"] = await self.write(
            "tech",
            "asset.save",
            resourceId=self.specs["FC-03"],
            code="FC-03-02",
            areaId=self.area_at["VMC-01"],
            location="工装柜 B-02",
            source="工具室",
        )
        categories = {
            c.name: c.id
            for c in await self.db.scalars(
                select(ProductCategory).where(ProductCategory.workshop_id == "main")
            )
        }
        for p, amount in zip(PARTS, (75, 95, 98, 180, 70, 65, 42, 28), strict=True):
            rid = await self.resource(
                "RM-" + p.code, p.title + "毛坯", "material", "件", p.material + " · " + p.stock + " mm"
            )
            self.specs["RM-" + p.code] = self.materials[p.code] = rid
            self.stock[p.code] = await self.write(
                "tech",
                "asset.save",
                resourceId=rid,
                code="L-" + p.code + "-01",
                areaId=self.area_at[p.stations[0]],
                quantity=amount,
                location="毛坯架 " + p.code,
                source="按图定尺备料",
            )
            self.products[p.code] = await self.write(
                "tech",
                "product.save",
                code=p.code,
                name=p.title,
                partNo=p.ref,
                customer=p.customer,
                material=p.material,
                categoryId=categories[p.category],
                drawingNo=p.ref,
                tags=[p.line, "车铣协同" if p.pcd else "车削" if p.profile else "铣削", p.category],
            )
            tooling = {stage: [self.specs[ref] for ref in refs] for stage, refs in EQUIPMENT[p.code].items()}
            await self.edition(p, inspection=inspection_plan(p), tooling=tooling, requires_sign=True)
            self.later(42)
        for code, (name, body) in read_models().items():
            if code not in self.specs:
                ensure(not self.large and code.startswith("RM-"), "training_data_conflict")
                continue
            self.models[code] = await self.write(
                "tech",
                "model.upload",
                resourceId=self.specs[code],
                version="R1",
                name=name,
                content=body,
                purpose="engineering",
                target="STEP",
                unit="mm",
                source="星桥精密技术组",
                license="原创流程演示，禁止投产",
                notes=TOOLS[code] + "。未做加工、运动或碰撞验证。",
                preferred=True,
            )
        for p in PARTS:
            version = await self.db.get(Version, self.versions[p.key])
            for i, operation in enumerate(version.operations[:2]):
                # The OP20 blank for a transferred part is in-process, not the virgin stock.
                # Archive only initial-set-up inputs against the as-purchased stock.
                if i:
                    continue
                equipment = EQUIPMENT[p.code].get(i + 1, ())
                await self.write(
                    "tech",
                    "setup.archive",
                    versionId=version.id,
                    operationId=operation["id"],
                    modelId=self.models["MC-" + p.stations[i]],
                    partFileId=self.docs[p.key]["model"],
                    stockModelId=self.models["RM-" + p.code],
                    toolModelIds=[self.models[k] for k in equipment if k.startswith("TA")],
                    fixtureModelIds=[self.models[k] for k in equipment if k.startswith("FC")],
                    datum=("端面及回转轴线" if p.profile else "底面、长边与零件中心")
                    + " · 离线参考，未作装夹验证",
                )

    async def place(self, num, items, due, note, *, forecast=None):
        first = self.parts[items[0][0]]
        ensure(all(self.parts[k].customer == first.customer for k, _ in items), "training_data_conflict")
        code = {"岚川智造": "LC", "青石工装": "QS", "远川流体": "YC", "澄岳输送": "CY"}[first.customer]
        oid = self.orders[num] = await self.write(
            "plan",
            "order.create",
            number=f"SO-{num}",
            customer=first.customer,
            due=self.day(due),
            note=note,
            reference=f"{code}-PO-{self.cursor:%y%m}-{num}",
            planStart=self.cursor.date().isoformat(),
            planEnd=self.day(due - 1),
            forecast=self.day(forecast if forecast is not None else due),
            items=[dict(productId=self.products[k], quantity=n) for k, n in items],
        )
        rows = await self.db.scalars(select(Line).where(Line.order_id == oid).order_by(Line.position))
        for row, (k, _) in zip(rows, items, strict=True):
            self.lines[num, k] = row.id

    async def dispatch(self, num, code, qty, index=1):
        p = self.parts[code]
        line = self.lines[num, code]
        key = await self.write(
            "plan",
            "batch.dispatch",
            number=f"MO-{num}-{index:02}",
            quantity=qty,
            versionId=self.versions[p.key],
            lineId=line,
        )
        tasks = list(
            await self.db.scalars(select(Task.id).where(Task.batch_id == key).order_by(Task.sequence))
        )
        return Lot(p, line, key, tasks, qty)

    def readings(self, lot, stage="final", fault=None):
        p = lot.part
        result = []
        for row in inspection_plan(p)["checks"]:
            if row["stage"] not in (stage, "both") or (fault and row["feature"] != fault):
                continue
            title, n, t, tool = next(v for v in p.features if v[0] == row["feature"])
            station = p.stations[0 if stage == "first" else -1]
            qc = "QC-01" if station.startswith("TC-") or station == "QC-01" else "QC-02"
            for _ in range(1 if stage == "first" or fault else min(lot.count, row["samples"])):
                self.serial += 1
                v = n + t * ((self.serial * 7 % 17 - 8) / 14 if not fault else -1.6)
                result.append(
                    dict(
                        feature=title,
                        value=f"{v:.3f}",
                        unit="mm",
                        lower=row["lower"],
                        upper=row["upper"],
                        gaugeId=self.gauges[qc, tool],
                    )
                )
        ensure(result, "missing_measurements")
        return result

    async def process(self, lot, index, *, done=None, program=None, recheck=False):
        p = lot.part
        actor, task = await self.start(lot, index)
        for spec in EQUIPMENT[p.code].get(index + 1, ()):
            suffix = "-02" if spec == "FC-03" and p.code == "J-707" else "-01"
            await self.write(
                actor,
                "task.use",
                id=task,
                assetId=self.assets[spec + suffix],
                quantity=1,
                note="核对领用编号与本序工装清单",
            )
        if program:
            await self.prepare_program(lot, index, program)
        self.later(8 if index == 2 else 12)
        n = lot.count if done is None else done
        if index == 0 and (await self.db.get(Batch, lot.batch)).first_article == "pending":
            await self.write(actor, "task.report", id=task, quantity=1, note="首件单独标识，送交尺寸复核")
            self.later(6)
            if recheck:
                await self.write(
                    "qa",
                    "task.first",
                    id=task,
                    decision="reject",
                    reason="油口偏小，待修正后复测",
                    measurements=self.readings(lot, "first", "油口 Ø"),
                )
                self.later(14)
                await self.write(
                    actor, "task.report", id=task, quantity=1, note="修正后重新送首件，待复核油口直径"
                )
            if n == 1:
                return
            await self.write(
                "qa",
                "task.first",
                id=task,
                decision="accept",
                reason="首件关键尺寸合格，允许本批继续",
                measurements=self.readings(lot, "first"),
            )
            n -= 1
        self.later(2 * n if index != 2 else n)
        await self.write(
            actor,
            "task.report",
            id=task,
            quantity=n,
            note=(
                "终检完成，实测记录随批"
                if index == 2
                else "本序自检合格，按批转出"
                if done is None
                else "首盘自检合格，按实绩报工"
            ),
        )

    async def finish(self, lot, *, until=3, program=None):
        for i in range(until):
            await self.process(lot, i, program=program if i == 0 else None)
        return lot

    async def accept(self, lot, qty=None, *, release=True):
        n = qty or lot.count
        # QC-01 / QC-02 are run by the inspector. Use a distinct authorised reviewer
        # for drawings that explicitly require independence from every reporter.
        reviewer = "admin" if inspection_plan(lot.part)["independent"] else "qa"
        await self.write(
            reviewer,
            "batch.decide",
            id=lot.batch,
            action="pass",
            quantity=n,
            note="按检验卡核对尺寸和外观，抽录关键实测值",
            measurements=self.readings(lot),
        )
        if release:
            await self.release(lot, n)

    async def release(self, lot, n):
        self.later(4)
        reviewer = "admin" if inspection_plan(lot.part)["independent"] else "qa"
        await self.write(
            reviewer,
            "batch.decide",
            id=lot.batch,
            action="release",
            quantity=n,
            note="检验记录与合格数量一致，转成品待发区",
        )
