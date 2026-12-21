"""Narrow, typed changes for the local practice environment only."""

from typing import Annotated, Literal, Self

from pydantic import Field, model_validator

from .fields import Id, Input

RuleKey = Literal["breakage", "chipping", "overload", "wear"]
Action = Literal["hold", "stop"]


class Permit(Input):
    type: Literal["permit"]
    action: Literal["hold", "stop", "adaptive"]
    level: Literal["manual", "auto", "off"]

    @model_validator(mode="after")
    def manual_adaptive(self) -> Self:
        if self.action == "adaptive" and self.level == "auto":
            raise ValueError("Adaptive practice must be manually started")
        return self


class Rule(Input):
    enabled: bool
    threshold: Annotated[int, Field(ge=10, le=95)]
    count: Annotated[int, Field(ge=2, le=5)]
    mode: Literal["alert", "manual", "auto"]
    action: Action | None

    @model_validator(mode="after")
    def coherent(self) -> Self:
        if (self.mode == "alert") != (self.action is None) or (self.action and not self.enabled):
            raise ValueError("Only enabled, explicitly armed templates can request a response")
        return self


class Template(Input):
    type: Literal["template"]
    key: RuleKey
    rule: Rule


class Drill(Input):
    type: Literal["exercise"]
    key: RuleKey
    response: Literal["normal", "ack", "reject", "timeout"]


class Decision(Input):
    type: Literal["decide"]
    id: Id
    accept: bool


class Limits(Input):
    target: Annotated[int, Field(ge=45, le=75)]
    floor: Annotated[int, Field(ge=70, le=95)]
    condition: Literal["stable", "rising", "high", "alarm", "gap", "timeout"]


class Adaptive(Input):
    type: Literal["adaptive"]
    settings: Limits


class End(Input):
    type: Literal["exit"]
    id: Id


class GuardChange(Input):
    nonce: Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{16,36}$")]
    stationId: Id
    channelId: Id
    revision: Annotated[int, Field(ge=0)]
    command: Annotated[Permit | Template | Drill | Decision | Adaptive | End, Field(discriminator="type")]

    def rights(self):
        if isinstance(self.command, Permit):
            return ["guard.authorize"]
        if isinstance(self.command, Template):
            return ["guard.configure"] + (["guard.operate"] if self.command.rule.action else [])
        return ["guard.operate"]
