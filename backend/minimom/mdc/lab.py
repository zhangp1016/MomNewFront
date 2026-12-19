"""Loopback fixtures. These are two alternative installations, never real controller settings."""

from typing import Literal, NamedTuple


class Cycle(NamedTuple):
    seconds: int
    phase: int
    rpm: int
    feed: int
    load: int
    tools: tuple[str, str]
    program: str


class Machine(NamedTuple):
    profile: str
    kind: Literal["lathe", "mill"]
    ua_port: int | None  # One SHDR adapter per installation uses the local MTConnect agent.
    cycle: Cycle

    @property
    def protocol(self):
        return "mtconnect" if self.ua_port is None else "opcua"


STANDALONE = {
    "SIM-01": Machine("通用立式加工中心", "mill", 4851, Cycle(58, 0, 3600, 620, 43, ("T06", "T09"), "O4201")),
    "SIM-02": Machine(
        "通用龙门加工中心", "mill", None, Cycle(87, 26, 5100, 890, 49, ("T12", "T14"), "O4202")
    ),
    "SIM-03": Machine(
        "通用数控车床", "lathe", 4853, Cycle(43, 13, 1850, 265, 37, ("T0101", "T0303"), "O4203")
    ),
}

# Program identifiers reference training documents. Sample cycles run independently
# of job state. No NC file is executed and no work report is derived from a counter.
TRAINING = {
    "TC-01": Machine(
        "精密数控车床", "lathe", 4853, Cycle(49, 15, 1650, 265, 37, ("T0101", "T0202"), "O01011")
    ),
    "TC-02": Machine(
        "短床身数控车床", "lathe", 4854, Cycle(43, 32, 1850, 225, 35, ("T0101", "T0303"), "O02011")
    ),
    "VMC-01": Machine(
        "立式加工中心 850", "mill", 4851, Cycle(62, 9, 3600, 620, 43, ("T05", "T06"), "O05021")
    ),
    "VMC-02": Machine(
        "立式加工中心 1060", "mill", None, Cycle(87, 41, 3150, 540, 49, ("T05", "T06"), "O05011")
    ),
    "VMC-03": Machine("钻铣加工中心", "mill", 4855, Cycle(53, 24, 5100, 430, 32, ("T09", "T08"), "O13012")),
}
MACHINES = STANDALONE | TRAINING
