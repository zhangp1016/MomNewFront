"""Apply the published inspection rules to the lot's actual revision, never today's default."""

from decimal import Decimal
from typing import Annotated, Literal

from pydantic import Field
from sqlalchemy import select

from .context import Job
from .fields import Code, Id, Input, Name, ensure
from .resources import available
from .tables import Asset, Resource, Task, Trace, Version

# Preserve the precision the inspector entered, including trailing zeros.
Reading = Annotated[str, Field(pattern=r"^-?[0-9]{1,10}(\.[0-9]{1,9})?$")]


class Measurement(Input):
    feature: Name
    value: Reading
    unit: Code
    lower: Reading | None = None
    upper: Reading | None = None
    gaugeId: Id | None = None

    async def capture(self, job: Job, task: Task, passing: bool):
        lo = Decimal(self.lower) if self.lower is not None else None
        hi = Decimal(self.upper) if self.upper is not None else None
        ensure(lo is None or hi is None or lo <= hi, "invalid_limits", 422)
        value = Decimal(self.value)
        out = (lo is not None and value < lo) or (hi is not None and value > hi)
        ensure(not passing or not out, "out_of_tolerance")
        record = {**self.model_dump(exclude_none=True), "outside": out}
        if self.gaugeId:
            gauge = await job.get(Asset, self.gaugeId)
            spec = await job.get(Resource, gauge.resource_id)
            ensure(spec.kind == "gauge", "not_a_gauge", 422)
            await available(job, gauge, spec, task.station_id, 1, inspecting_task=task.id)
            record.update(gaugeCode=gauge.code, validUntil=gauge.valid_until)
        return record


class Feature(Input):
    feature: Name
    stage: Literal["first", "final", "both"]
    unit: Code
    lower: Reading
    upper: Reading
    samples: Annotated[int, Field(ge=1, le=30)] = 1
    gauge: bool = True


class InspectionPlan(Input):
    independent: bool = False
    checks: Annotated[list[Feature], Field(max_length=10)] = []

    def validated(self):
        names = set()
        for row in self.checks:
            name = row.feature.casefold()
            ensure(name not in names, "duplicate_check", 422)
            names.add(name)
            ensure(Decimal(row.lower) <= Decimal(row.upper), "invalid_limits", 422)
            ensure(row.stage != "first" or row.samples == 1, "sample_count", 422)
        ensure(sum(r.samples for r in self.checks if r.stage != "first") <= 30, "sample_count", 422)
        return self.model_dump() if self.independent or self.checks else None


def needs_first(version):
    return any(r["stage"] in ("first", "both") for r in (version.inspection or {}).get("checks", []))


def check_review(job, version):
    if (version.inspection or {}).get("independent"):
        submitter = next(
            (e.get("personId") for e in reversed(version.decisions) if e["action"] == "submit"), None
        )
        ensure(job.actor.person_id not in (version.author_id, submitter), "independent_review", 403)


async def inspect(job, task, batch, stage, n, readings, passing):
    version = await job.get(Version, batch.version_id)
    plan = version.inspection or {}
    independent = plan.get("independent", False)
    if independent and passing:
        same = await job.db.scalar(
            select(Trace.id)
            .where(
                Trace.workshop_id == job.shop,
                Trace.batch_id == batch.id,
                Trace.operator_id == job.actor.person_id,
                Trace.action == "report",
            )
            .limit(1)
        )
        ensure(same is None and task.operator_id != job.actor.person_id, "independent_inspection", 403)
    # Release consumes only pieces previously passed, never counts a second measurement.
    required = {
        r["feature"]: r
        for r in plan.get("checks", [])
        if stage in ("first", "final") and r["stage"] in (stage, "both")
    }
    captured = []
    counts = dict.fromkeys(required, 0)
    for reading in readings:
        rule = required.get(reading.feature)
        if rule:
            ensure(reading.unit == rule["unit"], "check_unit", 422)
            ensure(not rule["gauge"] or reading.gaugeId, "gauge_required", 422)
            reading = reading.model_copy(update={k: rule[k] for k in ("lower", "upper")})
            counts[reading.feature] += 1
        record = await reading.capture(job, task, passing)
        if rule:
            record.update(sample=counts[reading.feature], required=True)
        captured.append(record)
    if passing:
        ensure(
            all(counts[name] >= min(n, rule["samples"]) for name, rule in required.items()),
            "missing_measurements",
            422,
        )
    detail = (
        {
            "inspection": {
                "versionId": version.id,
                "independent": independent,
                "stage": stage,
                "counts": counts,
            }
        }
        if plan
        else {}
    )
    return captured or None, detail
