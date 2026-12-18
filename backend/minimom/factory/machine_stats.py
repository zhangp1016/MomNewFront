"""Incremental time-weighted statistics for an installed channel. No task or quality mutations."""

from collections import Counter, deque
from statistics import median

from sqlalchemy import select

from .observations import timestamp
from .tables import MachineSample

KNOWN = {"idle", "running", "alarm"}
MAX_POINTS = 120_000


async def recent_load(db, active, at):
    """One bounded, scoped query. Only send the load points needed by the one-minute chart."""
    by_channel = {channel.id: sid for sid, channel in active.items()}
    traces = {sid: [] for sid in active}
    query = (
        select(MachineSample.channel_id, MachineSample.captured_ms, MachineSample.sample)
        .where(
            MachineSample.channel_id.in_(by_channel),
            MachineSample.captured_ms.between(at - 60000, at),
        )
        .order_by(MachineSample.channel_id, MachineSample.captured_ms, MachineSample.seq)
        .limit(min(30000, 300 * len(by_channel)))
    )
    for channel, stamp, row in await db.execute(query):
        trace = traces[by_channel[channel]]
        # Preserve gaps and use at most one peak per second on high-frequency channels.
        load = row.get("loadPct") if row["state"] in KNOWN else None
        if trace and stamp // 1000 == trace[-1][0] // 1000:
            old = trace.pop()[1]
            if load is not None and old is not None:
                load = max(load, old)
        trace.append((stamp, load))
    return traces


class Summary:
    def __init__(self, stale_seconds, *, engineering=True):
        self.limit = stale_seconds * 1000
        self.engineering = engineering
        self.start = None
        self.previous = None
        self.count = 0
        self.durations = Counter()
        self.missing = Counter()
        self.parts = self.resets = self.jumps = self.alarms = 0
        self.last_piece = None
        self.periods = []
        self.events = deque(maxlen=10)
        self.incident_refs = set()
        self.segments = {}
        self.peaks = {}
        self.last_alarm = None

    def finish_piece(self, at):
        if self.last_piece is not None:
            self.periods.append((at - self.last_piece) / 1000)
            for key, value in self.peaks.items():
                if key in self.segments or len(self.segments) < 200:
                    self.segments.setdefault(key, deque(maxlen=11)).append(value)
        self.peaks.clear()
        self.last_piece = at

    def add(self, at, row):
        if self.start is None:
            self.start = at
        self.count += 1
        state = row["state"]
        if state in KNOWN:
            for field in ("rpm", "loadPct", "feedMmMin", "powerKw"):
                self.missing[field] += int(row.get(field) is None)
        if self.previous:
            before, prev = self.previous
            gap = at - before
            prev_state = prev["state"]
            key = prev_state if gap < self.limit else "gap"
            self.durations[key] += gap
            if key not in KNOWN or state not in KNOWN or prev.get("program") != row.get("program"):
                self.last_piece = None
                self.peaks.clear()
            if key in KNOWN and state in KNOWN:
                a, b = prev.get("counter"), row.get("counter")
                if a is None or b is None:
                    self.last_piece = None
                    self.peaks.clear()
                elif b != a:
                    if b == a + 1:
                        self.parts += 1
                        self.finish_piece(at)
                    else:
                        self.resets += int(b < a)
                        self.jumps += int(b > a)
                        self.last_piece = None
                        self.peaks.clear()
        token = row.get("alarm") or ("告警" if state == "alarm" else None)
        new_alarm = token and token != self.last_alarm
        if new_alarm:
            self.alarms += 1
        incident = row.get("incident")
        new_incident = incident and incident["ref"] not in self.incident_refs
        if new_incident:
            self.incident_refs.add(incident["ref"])
        if new_incident or new_alarm:
            self.events.append(
                {
                    "at": at,
                    "alarm": token if new_alarm else None,
                    "kind": incident["category"] if new_incident else None,
                }
            )
        self.last_alarm = token
        if state == "running" and (row.get("feedMmMin") or 0) > 0 and row.get("loadPct") is not None:
            if self.engineering:
                identity = tuple(row.get(x) for x in ("program", "tool", "block"))
                if all(identity) and (identity in self.peaks or len(self.peaks) < 200):
                    self.peaks[identity] = max(self.peaks.get(identity, 0), row["loadPct"])
        self.previous = at, row

    def result(self, *, start=None, end=None, limited=False):
        begin = self.start if start is None else start
        last = self.previous[0] if self.previous else None
        stop = last if end is None else end
        durations = self.durations.copy()
        if not self.count:
            return {"samples": 0, "limited": limited}
        # No extrapolation across a long silence, including the tail of the requested window.
        if stop - last < self.limit:
            stop = last
        durations["gap"] += max(0, self.start - begin) + max(0, stop - last)
        valid = sum(durations[s] for s in KNOWN)
        span = stop - begin
        segments = []
        for (program, tool, block), values in self.segments.items():
            if len(values) < 2:
                continue
            prior = round(median(list(values)[:-1]), 2)
            delta = round(values[-1] - prior, 2)
            segments.append(
                dict(
                    program=program,
                    tool=tool,
                    block=block,
                    peak=values[-1],
                    baseline=prior,
                    delta=delta,
                    cycles=len(values),
                )
            )
        segments.sort(key=lambda s: abs(s["delta"]), reverse=True)
        return dict(
            samples=self.count,
            limited=limited,
            start=timestamp(begin),
            end=timestamp(stop),
            first=timestamp(self.start),
            last=timestamp(last),
            seconds={
                k: durations[k] / 1000 for k in ("running", "idle", "alarm", "offline", "unknown", "gap")
            },
            coverage=round(100 * valid / span, 1) if span else None,
            utilization=round(100 * durations["running"] / valid, 1) if valid else None,
            cycles=len(self.periods),
            median=round(median(self.periods), 2) if self.periods else None,
            periods=self.periods[-12:],
            parts=self.parts,
            resets=self.resets,
            jumps=self.jumps,
            alarms=self.alarms,
            incidents=len(self.incident_refs),
            events=list(reversed(self.events)),
            missing=dict(self.missing),
            comparisons=segments[:6],
        )


async def analyze(db, channel, actor, seconds, at):
    start = max(channel.created_at * 1000, at - seconds * 1000)
    summary = Summary(channel.stale_seconds, engineering="engineering.read" in actor.grants)
    query = (
        select(MachineSample.captured_ms, MachineSample.sample)
        .where(MachineSample.channel_id == channel.id, MachineSample.captured_ms.between(start, at))
        .order_by(MachineSample.captured_ms, MachineSample.seq)
        .limit(MAX_POINTS + 1)
    )
    cursor = await db.stream(query.execution_options(yield_per=1000))
    limited = False
    try:
        async for captured, sample in cursor:
            if summary.count == MAX_POINTS:
                limited = True
                break
            summary.add(captured, sample)
    finally:
        await cursor.close()
    result = summary.result(start=start, end=None if limited else at, limited=limited)
    if "tasks.read" not in actor.grants:
        result.pop("events", None)
        result.pop("incidents", None)
    return {**result, "window": seconds, "asOf": timestamp(at), "channelId": channel.id}
