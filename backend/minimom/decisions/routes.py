"""Reduce unfulfilled pieces to the work that still has to happen, once per actual lot."""

from collections import defaultdict
from dataclasses import dataclass, field
from math import ceil

from .inputs import Supply


@dataclass
class Step:
    name: str
    minutes: int | None
    resources: tuple = ()
    station: str | None = None
    task: str | None = None
    source: str = "工厂日历"
    # A started first-piece cycle keeps its machine and tools until the rest of the lot.
    continuation: bool = False
    locked: bool = False
    valid: str | None = None
    quantity: int = 0
    start: int | None = None
    end: int | None = None


@dataclass
class Chain:
    order: str
    batch: str
    number: str
    due: str
    order_number: str
    steps: list[Step] = field(default_factory=list)
    gaps: list[str] = field(default_factory=list)
    requires: list[str] = field(default_factory=list)
    waits: list[str] = field(default_factory=list)
    earliest: int = 0
    latest: int | None = None


def rate_for(profile, station, product, operation):
    applicable = [
        r
        for r in profile.rates
        if r.stationId == station and r.productId in (None, product) and r.operation in (None, operation)
    ]
    return max(applicable, key=lambda r: 2 * bool(r.productId) + bool(r.operation), default=None)


def chains(floor, cal, priority=None, alternate=None):
    cfg = cal.profile
    positions = {t: i for i, t in enumerate(cfg.queue)}
    estimates = {r.taskId: r for r in cfg.estimates}
    recoveries = {(r.batchId, r.code): r for r in cfg.recoveries}
    supply = Supply(floor)
    paths = []
    gaps = defaultdict(list)
    work = []
    for row in floor.rows.values():
        oid = row["id"]
        order = floor.orders[oid]
        issues = defaultdict(dict)
        for issue in row["issues"]:
            code = issue["code"]
            if code in {"unplanned", "replace", "conflict"}:
                gaps[oid].append(f"{issue['product']} · {issue['label']} {issue['quantity']} 件")
            elif code not in {"ship", "correction"}:
                issues[issue["batchId"]][code] = issue
        for line in order["items"]:
            for lot in line["batches"]:
                items = issues.get(lot["id"])
                if not items:
                    continue
                remaining = [floor.tasks[t["id"]] for t in lot["tasks"] if t["id"] in floor.tasks]
                first = remaining[0] if remaining else {}
                rank = positions.get(first.get("id"), len(positions))
                key = (
                    first.get("state") not in {"blocked", "running"},
                    oid != priority,
                    rank,
                    row["due"],
                    row["number"],
                    lot["batchNo"],
                )
                work.append((key, order, line, lot, items, remaining))
    for key, order, line, lot, items, remaining in sorted(work, key=lambda item: item[0]):
        p = Chain(order["id"], lot["id"], lot["batchNo"], order["due"], order["orderNo"], earliest=cal.now)
        paths.append(p)
        planned = order.get("schedule", {}).get("planStart")
        if planned and remaining and not any(t["state"] == "completed" for t in lot["tasks"]) and key[0]:
            p.earliest = max(p.earliest, cal.stamp(planned, "00:00"))
        if not cal.windows:
            p.gaps.append("缺少工作日或班次")
        for code, item in items.items():
            event = recoveries.get((lot["id"], code))
            if event:
                stamp = cal.parse(event.expected)
                if stamp < cal.now:
                    p.waits.append(item["label"])
                    p.gaps.append(item["label"] + "预计时间已过，需重新核实")
                else:
                    p.earliest = max(p.earliest, stamp)
                    p.requires.append(item["label"] + "按预计时间解除或具备条件")
            elif code in {"frozen", "technical", "blocked", "discrepancy"}:
                p.waits.append(item["label"])
                p.gaps.append(item["label"] + "，需核实恢复时间")

        def step(
            name,
            minutes,
            *,
            keys=(),
            station=None,
            task=None,
            source="工厂日历",
            locked=False,
            valid=None,
            continuation=False,
            n=0,
            path=p,
        ):
            if minutes is None:
                path.gaps.append(name + "缺工时")
            path.steps.append(
                Step(
                    name,
                    minutes,
                    tuple(dict.fromkeys(keys)),
                    station,
                    task,
                    source,
                    locked=locked,
                    continuation=continuation,
                    valid=valid,
                    quantity=n,
                )
            )

        if items.keys() & {"transit", "pending", "discrepancy"}:
            step("跨车间交接", cfg.transfer, keys=("handoff",))
        previous = None
        for t in remaining:
            tid = t["id"]
            swap = alternate and alternate.taskId == tid
            sid = alternate.stationId if swap else t["stationId"]
            station = floor.stations[sid]
            if not station["active"]:
                p.gaps.append(station["code"] + " 已停用")
            if previous and previous["area"] != station["area"]:
                step("跨车间交接", cfg.transfer, keys=("handoff",))
            previous = station
            locked = t["state"] in {"running", "blocked"}
            if t["state"] == "pendingInspection":
                n = lot["eligible"] - lot["good"]
            else:
                n = max(0, t["quantity"] - t["done"])
            rate = rate_for(cfg, sid, line["productId"], t["name"])
            manual = estimates.get(tid) if not swap else None
            if manual and cal.parse(manual.expires) < cal.now:
                p.gaps.append(station["code"] + " 剩余工时估计已过期")
            if manual:
                minutes = manual.minutes
                source = "人工剩余估计"
            elif rate:
                minutes = (0 if locked or t["state"] == "pendingInspection" else rate.setup) + ceil(
                    n * rate.unit
                )
                if swap:
                    minutes += alternate.extra
                source = "备选工位" if swap else "产品工时" if rate.productId else "工位工时"
            else:
                minutes = None
                source = "缺少工时"
            resources = ["station:" + sid]
            if t.get("operatorId"):
                resources.append("operator:" + t["operatorId"])
            elif not locked:
                p.requires.append(station["code"] + " 开工前确认人员")
            if rate and rate.shared:
                resources.append("shared:" + rate.shared)
            held, shortage, valid = supply.check(t, station)
            resources.extend(held)
            p.gaps.extend(shortage)
            name = station["code"] + " · " + t["name"]
            if t["state"] == "pendingInspection":
                name = station["code"] + " · " + ("复检" if "return" in items else "终检判定")
            gate = t.get("firstArticle") == "pending"
            if gate:
                # The machine stays occupied until the initial part has been checked.
                if not t["done"] and rate and not manual:
                    lead = rate.setup + ceil(rate.unit) + (alternate.extra if swap else 0)
                    step(
                        name + "首件",
                        lead,
                        keys=resources,
                        station=sid,
                        task=tid,
                        source=source,
                        locked=locked,
                        valid=valid,
                        n=1,
                    )
                    minutes = ceil(max(0, n - 1) * rate.unit)
                    n -= 1
                elif not t["done"] and manual:
                    p.gaps.append("需拆分首件与后续工时")
                step(
                    "首件确认",
                    cfg.first,
                    keys=(*resources, "first"),
                    station=sid,
                    locked=locked,
                    continuation=not locked and not t["done"],
                )
                p.requires.append("首件确认通过")
            if minutes != 0 or n:
                step(
                    name,
                    minutes,
                    keys=resources,
                    station=sid,
                    task=tid,
                    source=source,
                    locked=locked,
                    continuation=gate,
                    valid=valid,
                    n=n,
                )
            if swap:
                p.requires.append("按核准备选工位 " + station["code"] + " 执行并复核首件")
        if lot["eligible"] > lot["good"] and not remaining:
            p.gaps.append("缺少后续加工或检验路径")
        if lot["eligible"] > lot["released"]:
            step("质量放行", cfg.release, keys=("release",))
            p.requires.append("检验通过并按时放行")
    return paths, gaps
