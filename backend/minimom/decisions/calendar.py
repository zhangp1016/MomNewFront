"""Factory-local shifts and cutoffs. Resource occupancy uses absolute minutes, including across DST."""

from bisect import bisect_left, bisect_right
from collections import defaultdict
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

DAY = timedelta(days=1)
HORIZON = 366


class Calendar:
    def __init__(self, profile, timezone, at):
        self.zone = ZoneInfo(timezone)
        self.profile = profile
        self.now = (at + 59) // 60
        self.today = self.local(at // 60).date()
        self.windows = []
        self.cutoffs = []
        self.ends = []
        self.starts = []
        self.outages = defaultdict(list)
        self.week = set(profile.weekdays)
        self.closed = set(profile.closed)
        self.extra = set(profile.extra)
        shifts = sorted(profile.shifts, key=lambda s: s.start)
        for offset in range(-HORIZON, HORIZON + 1):
            day = self.today + offset * DAY
            if not self.works(day):
                continue
            for shift in shifts:
                start = self.stamp(day, shift.start)
                end = self.stamp(day + DAY if shift.end == "00:00" else day, shift.end)
                if start < end and (not self.ends or self.ends[-1] <= start):
                    self.starts.append(start)
                    self.ends.append(end)
                    self.windows.append((start, end))
            if profile.dispatch:
                self.cutoffs.append(self.stamp(day, profile.dispatch))
        for stop in profile.closures:
            self.outages[stop.stationId].append((self.parse(stop.start), self.parse(stop.end)))
        self.adjusted = {}

    def works(self, day):
        return (
            day.isoformat() in self.extra
            or day.isoweekday() in self.week
            and day.isoformat() not in self.closed
        )

    def stamp(self, day, at):
        return self.parse(day.isoformat() + "T" + at)

    def parse(self, value):
        return int(datetime.fromisoformat(value).replace(tzinfo=self.zone).timestamp() // 60)

    def local(self, minute):
        return datetime.fromtimestamp(minute * 60, self.zone)

    def show(self, minute):
        return self.local(minute).isoformat(timespec="minutes") if minute is not None else None

    def ranges(self, station):
        if station not in self.outages:
            return self.starts, self.ends
        if station not in self.adjusted:
            windows = self.windows
            for a, b in sorted(self.outages[station]):
                windows = [
                    part for s, e in windows for part in ((s, min(e, a)), (max(s, b), e)) if part[1] > part[0]
                ]
            self.adjusted[station] = ([s for s, _ in windows], [e for _, e in windows])
        return self.adjusted[station]

    def forward(self, earliest, duration, station=None):
        if duration == 0:
            return earliest, earliest
        starts, ends = self.ranges(station)
        i = bisect_right(ends, earliest)
        first = None
        while i < len(starts):
            start = max(starts[i], earliest)
            first = start if first is None else first
            if start + duration <= ends[i]:
                return first, start + duration
            duration -= ends[i] - start
            i += 1
        return None, None

    def backward(self, latest, duration, station=None):
        if duration == 0:
            return latest
        starts, ends = self.ranges(station)
        i = bisect_left(starts, latest) - 1
        while i >= 0:
            end = min(ends[i], latest)
            if end - duration >= starts[i]:
                return end - duration
            duration -= end - starts[i]
            i -= 1
        return None

    def due_limit(self, due, target):
        # No time of day was promised when the customer specified only a date.
        day = date.fromisoformat(due)
        if target.aim == "arrival":
            if target.leadDays is None or day.year <= 1:
                return None
            day -= target.leadDays * DAY
        if abs((day - self.today).days) > HORIZON:
            return None
        if target.aim == "ready":
            return self.stamp(day, target.time) if target.time else None
        if not self.cutoffs:
            return None
        end = self.stamp(day, target.time or "23:59")
        i = bisect_right(self.cutoffs, end)
        return self.cutoffs[i - 1] if i else None

    def delivery(self, ready, target):
        if target.aim == "ready":
            return ready
        if target.aim == "arrival" and target.leadDays is None:
            return None
        index = bisect_left(self.cutoffs, ready)
        if index >= len(self.cutoffs):
            return None
        dispatch = self.cutoffs[index]
        if target.aim == "dispatch":
            return dispatch
        stamp = self.local(dispatch) + DAY * target.leadDays
        return int(stamp.timestamp() // 60)
