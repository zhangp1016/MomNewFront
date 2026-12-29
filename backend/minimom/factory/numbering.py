"""Resource numbering. commit() holds the factory workspace lock until the receipt is durable."""

from typing import Annotated, Literal, Self

from pydantic import Field, StringConstraints, model_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .context import Action, Job
from .fields import Code, Id, Input, ensure
from .tables import Asset, Resource, ResourceNumbering, ResourceSequence

PREFIXES = {
    "machine": "SB",
    "fixture": "GJ",
    "toolAssembly": "DJ",
    "material": "WL",
    "gauge": "LJ",
    "asset": "SW",
    "batch": "PC",
}
PREFIX_PATTERN = r"^[A-Za-z0-9一-鿿]+(-[A-Za-z0-9一-鿿]+)*$"


class NumberRule(Input):
    prefix: Annotated[
        str, StringConstraints(strip_whitespace=True, pattern=PREFIX_PATTERN, max_length=12, to_upper=True)
    ]
    digits: Annotated[int, Field(ge=3, le=8)]
    automatic: bool


async def number_rules(db: AsyncSession, shop: str) -> dict:
    row = await db.get(ResourceNumbering, shop)
    if row:
        return row.rules
    # Equipment labels and incoming lot numbers are usually assigned before registration.
    return {
        key: {"prefix": prefix, "digits": 4, "automatic": key not in ("asset", "batch")}
        for key, prefix in PREFIXES.items()
    }


class SaveNumbering(Action):
    right = "resources.edit"
    kind: Literal["resource.numbering"]
    rules: dict[str, NumberRule]

    async def execute(self, job: Job):
        ensure(job.actor.factory_wide and not job.actor.area_id, "access_denied", 403)
        ensure(self.rules.keys() == PREFIXES.keys(), "number_rules", 422)
        ensure(len({r.prefix for r in self.rules.values()}) == len(PREFIXES), "number_prefix", 422)
        row = await job.db.get(ResourceNumbering, job.shop) or ResourceNumbering(workshop_id=job.shop)
        row.rules = {key: self.rules[key].model_dump() for key in PREFIXES}
        await job.put(row)
        return job.shop, "更新资源编号规则 · " + " / ".join(r["prefix"] for r in row.rules.values())


class NumberedAction(Action):
    id: Id | None = None
    code: Code | None = None
    autoNumber: bool = False

    @model_validator(mode="after")
    def one_code_source(self) -> Self:
        if self.autoNumber != (self.code is None) or (self.autoNumber and self.id):
            raise ValueError("Provide a code or explicitly request a new number when creating a record")
        return self

    async def resolve_code(self, job: Job, series: str) -> str:
        if self.code is not None:
            return self.code
        rule = (await number_rules(job.db, job.shop))[series]
        prefix, digits = rule["prefix"], rule["digits"]
        # Keep the counter when changing width or switching back to an earlier prefix.
        seq = await job.db.get(ResourceSequence, (job.shop, prefix))
        if seq is None:
            seq = ResourceSequence(workshop_id=job.shop, prefix=prefix, last_number=0)
        table = Asset if series in ("asset", "batch") else Resource
        start = seq.last_number + 1
        # Probe indexed exact codes in small windows. Existing labels (including
        # inactive records and stock outside the operator's area) cannot collide.
        while True:
            ensure(start <= 10**18, "number_exhausted")
            codes = [f"{prefix}-{n:0{digits}d}" for n in range(start, start + 64)]
            taken = set(
                await job.db.scalars(
                    select(table.code).where(table.workshop_id == job.shop, table.code.in_(codes))
                )
            )
            for n, code in enumerate(codes, start):
                if code not in taken:
                    seq.last_number = n
                    await job.put(seq)
                    return code
            start += len(codes)
