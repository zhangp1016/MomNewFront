"""One wire format for gateway observations and isolated playback. No actuation fields."""

from datetime import UTC, datetime
from typing import Annotated, Literal, Self

from pydantic import Field, field_validator, model_validator

from .fields import Code, Id, Input, Name, ensure

Incident = Literal["load", "sensor", "chipping", "breakage", "other"]
Value = Annotated[float, Field(ge=0, le=1_000_000, allow_inf_nan=False)]


class AlarmEvidence(Input):
    ref: Id
    category: Incident
    source: Name
    policy: Code
    detail: Name


class IndependentFeedback(Input):
    ref: Id
    source: Name
    state: Literal["stopped", "moving", "unknown"]


def time_ms(stamp: str) -> int:
    return round(datetime.fromisoformat(stamp).timestamp() * 1000)


def timestamp(milliseconds: int) -> str:
    return datetime.fromtimestamp(milliseconds / 1000, UTC).isoformat(timespec="milliseconds")


class Observation(Input):
    seq: Annotated[int, Field(ge=0, le=9007199254740991)]
    capturedAt: Annotated[
        str, Field(pattern=r"^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$")
    ]
    state: Literal["running", "idle", "alarm", "offline", "unknown"]
    mapping: (
        Annotated[str, Field(pattern=r"^(sim|edge)-(opcua|mtconnect)-(plain|protected)-[0-9a-f]{24}$")] | None
    ) = None
    mode: Literal["auto", "mdi", "jog", "edit", "manual", "other"] | None = None
    rpm: Value | None = None
    loadPct: Annotated[float, Field(ge=0, le=1000, allow_inf_nan=False)] | None = None
    feedMmMin: Value | None = None
    powerKw: Value | None = None
    tool: Code | None = None
    program: Code | None = None
    block: Code | None = None
    counter: Annotated[int, Field(ge=0, le=9007199254740991)] | None = None
    alarm: Name | None = None
    incident: AlarmEvidence | None = None
    feedback: IndependentFeedback | None = None

    @field_validator("capturedAt")
    @classmethod
    def normalize(cls, value: str) -> str:
        return timestamp(time_ms(value))

    @model_validator(mode="after")
    def coherent(self) -> Self:
        if self.state == "offline" and any(
            value is not None
            for key, value in self.model_dump().items()
            if key not in ("seq", "capturedAt", "state", "mapping")
        ):
            raise ValueError("Offline observations cannot include measurements")
        if self.incident and self.feedback:
            raise ValueError("Record independent feedback in a separate observation")
        return self


def ordered(items: list[Observation]) -> list[dict]:
    # Same sequence + same canonical payload is idempotent. Conflicts reject the entire batch.
    records = {}
    for item in items:
        sample = item.model_dump(exclude_none=True)
        ensure(item.seq not in records or records[item.seq] == sample, "sample_conflict")
        records[item.seq] = sample
    return sorted(records.values(), key=lambda row: (row["capturedAt"], row["seq"]))


def status(sample: dict | None, stale_seconds: int, at_ms: int) -> dict:
    if not sample:
        return {"state": "unknown", "quality": "missing"}
    stamp = sample["capturedAt"]
    state = sample["state"]
    if state == "offline":
        quality = "offline"
    elif at_ms - time_ms(stamp) >= stale_seconds * 1000:
        quality, state = "stale", "unknown"
    else:
        quality = "missing" if state == "unknown" else "valid"
    return {"state": state, "quality": quality, "capturedAt": stamp}


class GatewayBatch(Input):
    channelId: Id
    samples: Annotated[list[Observation], Field(min_length=1, max_length=120)]


class Replay(Input):
    samples: Annotated[list[Observation], Field(min_length=1, max_length=600)]
    staleSeconds: Annotated[int, Field(ge=3, le=900)] = 15

    def timeline(self):
        samples = ordered(self.samples)
        return {
            "mode": "replay",
            "samples": samples,
            "duplicates": len(self.samples) - len(samples),
            "staleSeconds": self.staleSeconds,
        }
