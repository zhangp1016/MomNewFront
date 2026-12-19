"""Production events by registration time, in the business time zone."""

from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

EVENTS = {
    "report": ("reported", 1),
    "report.correct": ("reported", -1),
    "ship": ("shipped", 1),
    "delivery.correct": ("shipped", -1),
    "delivery.return": ("shipped", -1),
    "first.accept": ("firstPassed", 1),
    "first.reject": ("firstRejected", 1),
    "release": ("released", 1),
    "pass": ("passed", 1),
    "scrap": ("scrapped", 1),
    "rework": ("reworked", 1),
}


def periods(calendar, day, cut):
    if not calendar:
        return []
    enabled = day in calendar.extra or (
        date.fromisoformat(day).isoweekday() in calendar.weekdays and day not in calendar.closed
    )
    if not enabled:
        return []
    return [
        dict(start=s.start, end=s.end if s.end != "00:00" else "24:00", counts=Counter())
        for s in sorted(calendar.shifts, key=lambda s: s.start)
        if s.start <= cut
    ]


def daily(orders, day, timezone, as_of=None, calendar=None):
    tz = ZoneInfo(timezone)
    baseline = (date.fromisoformat(day) - timedelta(days=1)).isoformat()
    events = {day: Counter(), baseline: Counter()}
    now = datetime.fromisoformat(as_of).astimezone(tz) if as_of else None
    cut = now.strftime("%H:%M:%S") if now and now.date().isoformat() == day else "23:59:59"
    shifts = periods(calendar, day, cut)
    station_counts = defaultdict(Counter)
    yesterday = Counter()
    outside = Counter()
    alike = {}
    for o in orders:
        for line in o["items"]:
            for lot in line["batches"]:
                tasks = {t["id"]: t for t in lot["tasks"]}
                for e in lot["records"]:
                    action = EVENTS.get(e["kind"])
                    if not action:
                        continue
                    local = datetime.fromisoformat(e["at"]).astimezone(tz)
                    d = local.date().isoformat()
                    if d not in events or (now and local > now):
                        continue
                    field, sign = action
                    n = e["quantity"] * sign
                    events[d][field] += n
                    clock = local.strftime("%H:%M:%S")
                    if clock > cut:
                        continue
                    task = tasks.get(e["taskId"])
                    if d == baseline:
                        yesterday[field] += n
                    else:
                        if task:
                            station_counts[task["stationCode"]][field] += n
                        slot = next((s for s in shifts if s["start"] <= clock < s["end"]), None)
                        (slot["counts"] if slot else outside)[field] += n
                    if not (field == "reported" and task and lot.get("drawing") and lot.get("versionId")):
                        continue
                    # Compare only equal lot sizes with the same part, drawing, routing and operation.
                    key = (
                        line["productId"],
                        lot["drawing"],
                        lot["versionId"],
                        task["stationId"],
                        task["name"],
                        lot["quantity"],
                    )
                    pair = alike.setdefault(
                        key,
                        dict(
                            product=line["productName"],
                            drawing=lot["drawing"],
                            version=lot.get("packageCode"),
                            station=task["stationCode"],
                            operation=task["name"],
                            size=lot["quantity"],
                            counts=Counter(),
                            lots=defaultdict(set),
                        ),
                    )
                    pair["counts"][d] += n
                    pair["lots"][d].add(lot["id"])
    pairs = [
        {
            **{k: v for k, v in p.items() if k not in ("counts", "lots")},
            "today": p["counts"][day],
            "yesterday": p["counts"][baseline],
            "samples": [len(p["lots"][x]) for x in (day, baseline)],
        }
        for p in alike.values()
        if len(p["lots"]) == 2
    ]
    pairs.sort(key=lambda p: (-abs(p["today"] - p["yesterday"]), p["station"], p["product"]))
    return {
        "days": [{"date": d, **v} for d, v in events.items()],
        "stations": [{"station": name, **v} for name, v in sorted(station_counts.items())],
        "cut": cut,
        "priorToCut": dict(yesterday),
        "shifts": shifts,
        "outside": dict(outside),
        "comparable": pairs[:8],
        "comparableCount": len(pairs),
    }


CHANGES = {
    "dispatch": "批次下达",
    "change": "批次换版",
    "technical.hold": "技术暂停",
    "technical.retain": "沿用原版",
    "technical.release": "解除暂停",
    "release": "放行",
    "delivery.correct": "交付冲销",
    "delivery.return": "客户退回",
    "ship": "登记交付",
    "freeze": "冻结",
    "unfreeze": "解除冻结",
    "rework": "返工",
    "scrap": "报废",
    "replacement": "补投",
    "pass": "判合格",
}


def movement(snapshot, orders, order_id=None):
    """Only compare the same order identity. Avoid interpreting a previous absence as a zero."""
    saved = snapshot.evidence
    before = {r["id"]: r for r in saved["rows"] if not order_id or r["id"] == order_id}
    current = {o["id"]: o for o in orders if not order_id or o["id"] == order_id}
    updates = []
    for oid, o in current.items():
        old = before.get(oid)
        if not old and o.get("deliveredOn"):
            continue
        now = dict(due=o["due"], available=o["available"], outstanding=o["outstanding"])
        previous = {k: old[k] for k in now} if old else None
        if previous == now:
            continue
        events = sorted(
            (
                dict(label=CHANGES[e["kind"]], qty=e["quantity"], batch=b["batchNo"], revision=e["revision"])
                for line in o["items"]
                for b in line["batches"]
                for e in b["records"]
                if e["revision"] > snapshot.revision and e["kind"] in CHANGES
            ),
            key=lambda e: e["revision"],
            reverse=True,
        )
        updates.append(
            dict(
                id=oid,
                number=o["orderNo"],
                before=previous,
                now=now,
                events=events[:6],
                eventCount=len(events),
            )
        )
    updates.sort(
        key=lambda v: (
            v["before"] is None,
            v["now"]["available"] - (v["before"] or v["now"])["available"],
            v["number"],
        )
    )
    return dict(
        day=saved["day"],
        at=snapshot.recorded_at,
        revision=snapshot.revision,
        updates=updates,
        removed=len(before.keys() - current.keys()),
    )
