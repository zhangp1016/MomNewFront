"""Typed, opt-in planning inputs. All durations are working minutes unless explicitly dated."""

from datetime import datetime
from typing import Annotated, Literal

from pydantic import AfterValidator, Field, StringConstraints, model_validator

from ..factory.fields import Code, Day, Id, Input, Name

Clock = Annotated[str, StringConstraints(pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")]
Minutes = Annotated[int, Field(ge=0, le=525600)]
Duration = Annotated[int, Field(ge=1, le=525600)]


def local_time(value):
    if datetime.fromisoformat(value).isoformat(timespec="minutes") != value or len(value) != 16:
        raise ValueError("Expected local day and minute")
    return value


Stamp = Annotated[str, AfterValidator(local_time)]
Approvals = Literal["machine", "program", "fixture", "person", "first", "inspection"]
REQUIRED = {
    "machine": "设备资格",
    "program": "程序适用",
    "fixture": "工装与量具",
    "person": "人员",
    "first": "首件要求",
    "inspection": "检验窗口",
}


class Shift(Input):
    start: Clock
    end: Clock

    @model_validator(mode="after")
    def ordered(self):
        if self.start >= self.end and self.end != "00:00":
            raise ValueError("Split overnight shifts at midnight")
        return self


class Closure(Input):
    stationId: Id
    start: Stamp
    end: Stamp

    @model_validator(mode="after")
    def ordered(self):
        if self.start >= self.end:
            raise ValueError("End before start")
        return self


class Rate(Input):
    stationId: Id
    productId: Id | None = None
    operation: Name | None = None
    setup: Minutes
    unit: float = Field(gt=0, le=10080, allow_inf_nan=False)
    shared: Code | None = None


class Estimate(Input):
    taskId: Id
    minutes: Duration
    expires: Stamp


class Recovery(Input):
    batchId: Id
    code: Literal[
        "technical",
        "blocked",
        "discrepancy",
        "frozen",
        "transit",
        "pending",
        "first",
        "ready",
        "rework",
        "replacement",
        "running",
    ]
    expected: Stamp


class Target(Input):
    orderId: Id
    aim: Literal["dispatch", "arrival", "ready"] = "dispatch"
    time: Clock | None = None
    leadDays: int | None = Field(default=None, ge=0, le=365)
    partial: bool = False


class Alternate(Input):
    taskId: Id
    stationId: Id
    checked: Annotated[list[Approvals], Field(max_length=6)]
    extra: Minutes
    reference: Name
    expires: Day


class Settings(Input):
    # Missing is different from zero. A new installation has no assumed calendar or cycle times.
    pilot: bool = True
    shadow: bool = False
    captureAt: Clock = "08:00"
    keepDays: int = Field(default=180, ge=30, le=730)
    weekdays: Annotated[list[Annotated[int, Field(ge=1, le=7)]], Field(max_length=7)] = []
    shifts: Annotated[list[Shift], Field(max_length=6)] = []
    closed: Annotated[list[Day], Field(max_length=365)] = []
    extra: Annotated[list[Day], Field(max_length=365)] = []
    closures: Annotated[list[Closure], Field(max_length=500)] = []
    dispatch: Clock | None = None
    transfer: Minutes | None = None
    first: Minutes | None = None
    release: Minutes | None = None
    rates: Annotated[list[Rate], Field(max_length=2000)] = []
    estimates: Annotated[list[Estimate], Field(max_length=2000)] = []
    recoveries: Annotated[list[Recovery], Field(max_length=1000)] = []
    targets: Annotated[list[Target], Field(max_length=1000)] = []
    alternates: Annotated[list[Alternate], Field(max_length=1000)] = []
    queue: Annotated[list[Id], Field(max_length=2000)] = []

    @model_validator(mode="after")
    def consistent(self):
        spans = sorted((s.start, "24:00" if s.end == "00:00" else s.end) for s in self.shifts)
        if any(a[1] > b[0] for a, b in zip(spans, spans[1:], strict=False)):
            raise ValueError("Shifts overlap")
        if set(self.extra).intersection(self.closed) or self.shadow and not self.pilot:
            raise ValueError("Conflicting calendar or pilot flags")
        for keys in [
            self.weekdays,
            self.queue,
            self.closed,
            self.extra,
            [(r.stationId, r.productId, r.operation) for r in self.rates],
            [r.taskId for r in self.estimates],
            [r.taskId for r in self.alternates],
            [r.orderId for r in self.targets],
            [(r.batchId, r.code) for r in self.recoveries],
        ]:
            if len(set(keys)) != len(keys):
                raise ValueError("Duplicate planning assumptions")
        return self


class Version(Input):
    revision: int = Field(ge=0)
    version: int = Field(ge=0)


class Update(Version):
    profile: Settings


class Trial(Version):
    at: int = Field(ge=1, le=253402300799)
    focus: Id | None = None
    strategy: Literal["baseline", "priority", "alternate", "split"] = "baseline"
    taskId: Id | None = None
    batchId: Id | None = None
    quantity: int | None = Field(default=None, gt=0, le=10000000)
    # A hypothetical calendar or rates can be tested locally. Approvals only come from the saved profile.
    assumptions: Settings | None = None
    example: bool = False

    @model_validator(mode="after")
    def consistent(self):
        if self.strategy != "baseline" and not self.focus:
            raise ValueError("Select an order")
        if (self.strategy == "alternate") != bool(self.taskId):
            raise ValueError("Select the replacement task")
        if bool(self.batchId) != (self.strategy == "split") or bool(self.quantity) != bool(self.batchId):
            raise ValueError("Select a batch and quantity")
        if self.example and not self.assumptions:
            raise ValueError("Missing sample assumptions")
        return self
