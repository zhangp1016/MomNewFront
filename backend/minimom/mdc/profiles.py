"""Trusted, local point configuration. Never take a network address from a browser."""

import hashlib
import json
import logging
import math
from collections import Counter
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, PrivateAttr, model_validator

from ..factory.fields import Id
from .lab import MACHINES

LOG = logging.getLogger(__name__)
NS = "urn:minimom:mdc:lab"
PROTOCOLS = {"opcua": "OPC UA", "mtconnect": "MTConnect"}
MEASUREMENTS = ("rpm", "loadPct", "feedMmMin", "powerKw")
FIELDS = ("state", "mode", *MEASUREMENTS, "program", "block", "tool", "counter", "alarm")
AUX = ("tick", "eventRef", "event", "experiment")
UNITS = {"rpm": "r/min", "loadPct": "%", "feedMmMin": "mm/min", "powerKw": "kW"}
LABELS = dict(
    zip(
        FIELDS,
        (
            "执行状态",
            "运行模式",
            "主轴转速",
            "主轴负载",
            "进给速度",
            "主轴功率",
            "程序号",
            "程序段",
            "刀号",
            "机床计数",
            "报警信息",
        ),
        strict=True,
    )
)


class Source(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    channel: Id
    station: Id
    asset: Id
    factory: Id
    name: Id
    protocol: Literal["opcua", "mtconnect"]
    profile: str = Field(min_length=1, max_length=80)
    endpoint: str
    namespace: str = ""
    points: dict[str, str]
    scale: dict[str, float] = Field(default_factory=dict)
    states: dict[str, str] = Field(default_factory=dict)
    modes: dict[str, str] = Field(default_factory=dict)
    simulated: bool = False
    period: float = Field(default=1, ge=0.25, le=60)
    max_age: float | None = Field(default=None, gt=0, le=900)
    device: str = ""
    authRef: Id | None = None
    _configuration: Path | None = PrivateAttr(default=None)

    @model_validator(mode="after")
    def check(self):
        site = urlsplit(self.endpoint)
        schemes = {"opcua": ("opc.tcp",), "mtconnect": ("http", "https")}
        if (
            not site.hostname
            or site.scheme not in schemes[self.protocol]
            or site.username is not None
            or site.password is not None
            or site.query
            or site.fragment
            or site.port == 0
        ):
            raise ValueError("Invalid protocol endpoint")
        if self.authRef and (self.simulated or site.scheme == "http"):
            raise ValueError("Credentials require OPC UA security or HTTPS on a field source")
        if self.simulated and (
            site.hostname != "127.0.0.1"
            or "tick" not in self.points
            or self.name not in MACHINES
            or MACHINES[self.name].protocol != self.protocol
        ):
            raise ValueError("Simulation requires loopback and an observation clock")
        if (
            "state" not in self.points
            or set(self.points) - set(FIELDS + AUX)
            or not all(s.strip() and len(s) <= 256 for s in self.points.values())
            or len(set(self.points.values())) != len(self.points)
            or set(self.scale) - set(MEASUREMENTS)
            or set(self.scale) - set(self.points)
            or any(not math.isfinite(x) or x <= 0 for x in self.scale.values())
        ):
            raise ValueError("Invalid point mapping")
        if self.device and not self.device.replace("-", "").replace("_", "").isalnum():
            raise ValueError("Expected device name")
        return self

    @property
    def mapping(self):
        """Bind observations to a specific config without disclosing addresses or file paths."""
        data = self.model_dump(exclude={"profile"})
        digest = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()[:24]
        transport = "protected" if self.authRef or self.endpoint.startswith("https://") else "plain"
        return f"{'sim' if self.simulated else 'edge'}-{self.protocol}-{transport}-{digest}"

    @property
    def simulated_lathe(self):
        return self.simulated and MACHINES[self.name].kind == "lathe"

    def matches(self, channel):
        return (self.channel, self.asset, self.station, self.factory) == (
            channel.id,
            channel.asset_id,
            channel.station_id,
            channel.workshop_id,
        ) and channel.active_station == channel.station_id

    def public(self):
        return {
            "protocol": PROTOCOLS[self.protocol],
            "profile": self.profile,
            "simulated": self.simulated,
            "points": len(set(FIELDS) & self.points.keys()),
            "period": self.period,
        }


def registry(directory: Path | None, *, partial=False) -> dict[str, Source]:
    if directory is None:
        return {}
    rows = json.loads((directory / "sources.json").read_text())
    if not isinstance(rows, list) or not rows:
        raise ValueError("Expected a nonempty list of sources")

    # Ambiguous assignments must disable both entries, never pick the first one.
    def counts(key):
        return Counter(r[key] for r in rows if isinstance(r, dict) and isinstance(r.get(key), str))

    names, channels = counts("name"), counts("channel")
    result = {}
    for index, raw in enumerate(rows, 1):
        try:
            site = Source.model_validate(raw)
            if names[site.name] != 1 or channels[site.channel] != 1:
                raise ValueError("Duplicate channel or machine")
        except ValueError:
            if not partial:
                raise
            LOG.error("Skipping invalid or duplicate source at row %s", index)
            continue
        site._configuration = directory
        result[site.channel] = site
    if not result:
        raise ValueError("No valid sources")
    return result


def local_sources(directory):
    """A damaged optional local registry disables lab actions, not business access."""
    try:
        return registry(directory, partial=True)
    except (OSError, ValueError):
        LOG.error("Local MDC metadata unavailable. Check sources.json and restart.")
        return {}


def starter(channel, protocol, points):
    """A non-routable example. Never export deployed endpoints, credentials or lab-only fields."""
    ua = protocol == "opcua"
    return {
        "factory": channel.workshop_id,
        "station": channel.station_id,
        "asset": channel.asset_id,
        "channel": channel.id,
        "name": channel.id,
        "profile": "标准点位示例 · 请按设备手册核对",
        "protocol": protocol,
        "endpoint": "opc.tcp://change-me.invalid:4840/" if ua else "http://change-me.invalid:5000",
        "namespace": "",
        "device": "" if ua else "CHANGE-ME",
        "points": {k: f"ns=2;s=Machine.{k}" if ua else k for k in points},
        "scale": {} if ua else {k: v for k, v in (("powerKw", 0.001), ("feedMmMin", 60)) if k in points},
        "states": {},
        "modes": {},
        "period": 1,
        "simulated": False,
    }


def sim_source(index, **binding):
    if index not in (1, 2, 3):
        raise ValueError("Unknown simulator")
    return virtual_source(f"SIM-{index:02d}", **binding)


def virtual_source(name, **binding):
    spec = MACHINES[name]
    mt = spec.protocol == "mtconnect"
    return Source(
        **binding,
        name=name,
        protocol=spec.protocol,
        profile=spec.profile,
        endpoint="http://127.0.0.1:5062" if mt else f"opc.tcp://127.0.0.1:{spec.ua_port}/minimom/",
        namespace=NS if not mt else "",
        points={k: k if mt else "Machine." + k for k in FIELDS + AUX},
        scale={"powerKw": 0.001, "feedMmMin": 60} if mt else {},
        device=name if mt else "",
        simulated=True,
    )


def normalize(site: Source, values: dict) -> dict:
    """Map already decoded point values. Missing numerical values never become zero."""

    def value(key):
        x = values.get(key)
        return None if x in (None, "", "UNAVAILABLE", "NONE") else str(x).strip()

    raw = value("state") or "unknown"
    state = site.states.get(raw, raw).lower()
    state = {"active": "running", "ready": "idle", "interrupted": "alarm"}.get(state, state)
    if state == "offline" or values.get("availability") == "UNAVAILABLE":
        return {"state": "offline"}
    row = {"state": state if state in ("idle", "alarm", "running") else "unknown"}
    if raw_mode := value("mode"):
        mode = site.modes.get(raw_mode, raw_mode).lower()
        mode = {"automatic": "auto", "manual_data_input": "mdi"}.get(mode, mode)
        row["mode"] = mode if mode in {"auto", "manual", "mdi", "edit", "jog"} else "other"
    for k in MEASUREMENTS + ("counter",):
        try:
            num = float(value(k)) * site.scale.get(k, 1)
        except (TypeError, ValueError, OverflowError):
            continue
        if k == "counter":
            if 0 <= num <= 9007199254740991 and num.is_integer():
                row[k] = int(num)
        elif 0 <= num <= (1000 if k == "loadPct" else 1_000_000):
            row[k] = round(num, 4)
    for k in ("program", "block", "tool", "alarm"):
        text = value(k)
        if text and len(text) <= (120 if k == "alarm" else 40) and text.isprintable():
            row[k] = text
    return row
