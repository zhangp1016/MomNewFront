"""A simulation-only detector. It has no transport, PLC connection or output address."""

import re
from collections import deque

from .runtime import FAULTS


class Detector:
    def __init__(self):
        self.window = deque(maxlen=4)

    def observe(self, row, at):
        # Demonstration thresholds are meaningful only for our generated cutting cycles.
        if (
            row.get("state") != "running"
            or (row.get("feedMmMin") or 0) <= 0
            or not row.get("rpm")
            or row.get("loadPct") is None
        ):
            self.window.clear()
            return None
        key = (row.get("program"), row.get("tool"), row.get("block"))
        if self.window and (key != self.window[-1][0] or not 0 < at - self.window[-1][1] <= 2200):
            self.window.clear()
        self.window.append((key, at, row["loadPct"]))
        if len(self.window) == 4:
            a, b, c, d = (x[2] for x in self.window)
            base = (a + b) / 2
            if 15 < base < 70 and min(c, d) > max(80, base * 1.6):
                return "chipping"
            if 15 < base < 70 and max(c, d) < base * 0.15:
                return "breakage"
        return None


class LabObserver:
    def __init__(self, runtime, site):
        self.runtime = runtime
        self.site = site
        self.detector = Detector()
        self.previous = None
        self.experiment = None

    def evaluate(self, row, values, at):
        if not self.site.simulated:
            return
        # The C++ Agent uppercases SHDR event strings. Canonicalize only the lab fields,
        # never general program or tool identifiers.
        ref, event, experiment = (
            str(values.get(key) or "").lower() for key in ("eventRef", "event", "experiment")
        )
        if experiment != self.experiment:
            self.detector = Detector()
            self.experiment = experiment
        kind = self.detector.observe(row, at)
        if not (ref or experiment) or row["state"] == "offline":
            return
        run = self.runtime.last(self.site.channel)
        if not run or not re.fullmatch(r"[0-9a-f]{32}", str(ref or experiment)):
            return
        trial = run[0]
        token = trial["id"]
        if (
            experiment == token
            and kind
            and not trial["detected"]
            and not trial["finished"]
            and trial["scenario"] in FAULTS
        ):
            self.runtime.mark(token, detected=at)
            row["incident"] = dict(
                ref=token,
                category=kind,
                source="模拟信号分析",
                policy="LAB-LOAD-01",
                detail="连续两次切削负载" + ("突降" if kind == "breakage" else "越限") + " · 仅虚拟联调",
            )
        if ref != token or (ref, event) == self.previous:
            return
        self.previous = (ref, event)
        if event == "chipping" and trial["scenario"] == "reference":
            row["incident"] = dict(
                ref=token,
                category="chipping",
                source="固定样例",
                policy="SIM-01",
                detail="样例注入 · 非算法识别",
            )
        elif event in ("moving", "stopped"):
            row["feedback"] = dict(ref=token, source="虚拟机床独立反馈", state=event)
            self.runtime.mark(token, **{event: at})
