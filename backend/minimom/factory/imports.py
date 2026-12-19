"""Atomic CSV onboarding. Preview and commit use the same parser and identity checks."""

import csv
from io import StringIO
from typing import Annotated, Literal

from fastapi import APIRouter, Request
from pydantic import Field, ValidationError
from sqlalchemy import select

from ..config import API
from ..identity.api import Principal
from .context import Action, Job
from .engineering import SaveProduct
from .fields import ensure
from .read import begin
from .resources import SaveAsset, SaveResource
from .tables import Asset, Product, ProductCategory, Resource

router = APIRouter(prefix=API + "/workshops/{workshop_id}", tags=["factory"])
COLUMNS = {
    "products": ["产品编号", "产品名称", "图号", "材料", "客户", "分类"],
    "resources": ["规格编号", "规格名称", "类别", "单位", "实物编号", "数量", "存放位置", "来源"],
}
TYPES = {
    "制造设备": "machine",
    "材料与毛坯": "material",
    "工装夹具": "fixture",
    "刀具与刀柄": "toolAssembly",
    "检测与量具": "gauge",
}


class ImportRows(Action):
    kind: Literal["directory.import"]
    target: Literal["products", "resources"]
    csvText: Annotated[str, Field(min_length=1, max_length=96000)]

    @property
    def right(self):
        return "products.edit" if self.target == "products" else "resources.edit"

    async def prepare(self, job):
        ensure(job.actor.stations is None, "order_scope", 403)
        products = self.target == "products"
        if not products:
            job.require("assets.edit")
        try:
            reader = csv.reader(StringIO(self.csvText.lstrip("\ufeff")), strict=True)
            rows = [[v.strip() for v in row] for row in reader if any(v.strip() for v in row)]
        except csv.Error:
            ensure(False, "csv_format", 422)
        ensure(rows and rows[0] == COLUMNS[self.target], "csv_format", 422)
        ensure(2 <= len(rows) <= 101, "csv_rows", 422)
        col = 0 if products else 4
        codes = {row[col] for row in rows[1:] if len(row) > col}
        model = Product if products else Asset
        seen = set(
            await job.db.scalars(
                select(model.code).where(model.workshop_id == job.shop, model.code.in_(codes))
            )
        )
        categories = {}
        specs = {}
        if products:
            for row in await job.db.scalars(
                select(ProductCategory).where(ProductCategory.workshop_id == job.shop)
            ):
                categories.setdefault(row.name, []).append(row.id)
        else:
            specs = {
                r.code: (r.name, r.kind, r.unit, r.active, r.consumable, r.id)
                for r in await job.db.scalars(
                    select(Resource).where(
                        Resource.workshop_id == job.shop, Resource.code.in_([r[0] for r in rows[1:]])
                    )
                )
            }
        checks, commands = [], []
        for i, row in enumerate(rows[1:], start=2):
            item = {
                "line": i,
                "code": row[col] if len(row) > col else "",
                "name": row[1] if len(row) > 1 else "",
                "problem": "",
            }
            checks.append(item)
            if len(row) != len(COLUMNS[self.target]) or any(not v for v in (row[:5] if products else row)):
                item["problem"] = "列数或必填项不正确"
                continue
            if row[col] in seen:
                item["problem"] = "编号已存在或文件内重复"
                continue
            seen.add(row[col])
            try:
                if products:
                    code, name, drawing, material, customer, label = row
                    ids = categories.get(label, [])
                    if label and label != "未分类" and len(ids) != 1:
                        item["problem"] = "分类不存在或重名，请核对分类或留空"
                        continue
                    commands.append(
                        SaveProduct(
                            kind="product.save",
                            code=code,
                            name=name,
                            customer=customer,
                            drawingNo=drawing,
                            material=material,
                            categoryId=ids[0] if len(ids) == 1 else None,
                        )
                    )
                else:
                    code, name, kind, unit, asset, qty, location, source = row
                    if kind not in TYPES or not qty.isascii() or not qty.isdecimal() or len(qty) > 8:
                        item["problem"] = "类别或数量格式有误"
                        continue
                    spec = SaveResource(
                        kind="resource.save", code=code, name=name, type=TYPES[kind], unit=unit
                    )
                    expected = (name, spec.type, unit, True)
                    prior = specs.get(code)
                    if prior and prior[:4] != expected:
                        item["problem"] = "同规格的名称、类别、单位或启用状态不一致"
                        continue
                    if prior is None:
                        specs[code] = (*expected, False, None)
                        commands.append(spec)
                    if int(qty) != 1 and spec.type != "material" and not specs[code][4]:
                        item["problem"] = "逐件管理实物的数量必须为 1"
                        continue
                    commands.append(
                        (
                            code,
                            SaveAsset(
                                kind="asset.save",
                                code=asset,
                                quantity=int(qty),
                                location=location,
                                source=source,
                                resourceId="pending",
                                areaId=None,
                            ),
                        )
                    )
            except ValidationError:
                item["problem"] = "内容格式或字段长度有误"
        return checks, commands, specs

    async def execute(self, job):
        checks, commands, specs = await self.prepare(job)
        ensure(not any(r["problem"] for r in checks), "csv_conflict")
        ids = {code: s[-1] for code, s in specs.items()}
        first = None
        for cmd in commands:
            if isinstance(cmd, tuple):
                code, asset = cmd
                cmd = asset.model_copy(update={"resourceId": ids[code]})
            entity, _ = await cmd.execute(job)
            if isinstance(cmd, SaveResource):
                ids[cmd.code] = entity
            else:
                first = first or entity
        label = "产品" if self.target == "products" else "实物或批次"
        return first, f"批量登记{label} · {len(checks)} 项"


@router.post("/imports/check")
async def check(request: Request, actor: Principal, workshop_id: str, command: ImportRows) -> dict:
    actor.require(command.right, workshop_id)
    ensure(not request.query_params, "invalid_query", 422)
    async with request.app.state.database.sessions() as db:
        revision = await begin(db, workshop_id)
        rows, _, _ = await command.prepare(Job(db, actor.for_right(command.right), revision))
        return {"revision": revision, "rows": rows}
