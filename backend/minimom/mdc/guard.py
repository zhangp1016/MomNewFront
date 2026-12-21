"""Observe decoded loopback samples. There is no real-machine write path."""

import re
from collections import deque
from statistics import median
from uuid import uuid4

from .guard_store import CONFIRM_MS, Lab, connected, permitted
from .lab import MACHINES
from .runtime import FAULTS

NAMES = {"breakage": "负载突降", "chipping": "齿间冲击偏差", "overload": "持续过载", "wear": "同段负载上升"}
CATEGORIES = {"breakage": "breakage", "chipping": "chipping", "overload": "load", "wear": "other"}


class Detector:
    """Do not bridge missing samples, different tools, blocks or non-cutting periods."""

    def __init__(self):
        self.reset()

    def reset(self):
        self.key = None
        self.last = None
        self.samples = deque(maxlen=16)
        self.reference = []
        self.pieces = deque(maxlen=8)
        self.piece = None
        self.loads = []
        self.reported = set()

    def observe(self, row, at, feature, templates):
        key = (row.get("program"), row.get("tool"), row.get("block"))
        if (
            not all(key)
            or row.get("state") != "running"
            or row.get("mode") != "auto"
            or not row.get("feedMmMin")
            or not row.get("rpm")
            or row.get("loadPct") is None
            or row.get("alarm")
        ):
            self.reset()
            return
        if key != self.key or not 0 < at - self.last <= 1800:
            self.reset()
        self.key, self.last = key, at
        load = row["loadPct"]
        impact = int(feature[6:]) if re.fullmatch(r"impact\d{1,3}", feature) else None
        self.samples.append((load, impact))
        if len(self.reference) < 4:
            self.reference.append(load)
        if re.fullmatch(r"piece\d{1,3}", feature):
            piece = int(feature[5:])
            if piece != self.piece:
                if self.piece is not None and piece == self.piece + 1 and len(self.loads) >= 2:
                    self.pieces.append(median(self.loads))
                else:
                    self.pieces.clear()
                self.piece, self.loads = piece, []
            self.loads.append(load)
        for kind, rule in templates.items():
            if not rule["enabled"] or kind in self.reported:
                continue
            values = [s[0] for s in self.samples]
            n, limit = rule["count"], rule["threshold"]
            base = None
            if kind == "chipping":
                values = [s[1] for s in self.samples]
            if kind == "breakage":
                if len(values) < 4 + n or (base := median(self.reference)) < 15:
                    continue
                limit = base * (100 - limit) / 100
            if kind == "wear":
                values = list(self.pieces)
                if len(values) <= n or (base := values[0]) < 15:
                    continue
                limit = base * (100 + limit) / 100
            if len(values) < n or None in values[-n:]:
                continue
            if max(values[-n:]) <= limit if kind == "breakage" else min(values[-n:]) >= limit:
                self.reported.add(kind)
                return dict(kind=kind, values=values[-12:], reference=base, limit=round(limit, 2), count=n)


def incident(token, evidence):
    kind = evidence["kind"]
    unit = {"wear": "件", "chipping": "组齿级特征"}.get(kind, "点")
    return dict(
        ref=token,
        category=CATEGORIES[kind],
        source="模拟信号分析",
        policy=f"LAB-{kind.upper()}-02",
        detail=f"{NAMES[kind]} · 连续 {evidence['count']} {unit} · 触发界限 {evidence['limit']:g}%",
    )


class LabObserver:
    def __init__(self, runtime, site):
        self.runtime = runtime
        self.site = site
        self.lab = Lab(runtime, site) if site.simulated else None
        self.detector = Detector()
        self.previous = None
        self.context = None

    def evaluate(self, row, values, at):
        if not self.lab:
            return
        # MTConnect may uppercase SHDR events. Never normalize program/tool identifiers.
        ref, event, token = (
            str(values.get(key) or "").lower() for key in ("eventRef", "event", "experiment")
        )
        if not re.fullmatch(r"[0-9a-f]{32}", token):
            token = ""
        config = self.lab.policy(at)
        context = (token, config["revision"])
        if self.context != context:
            self.detector.reset()
            self.context = context
        if not (ref or token) or ref == "unavailable" and not token:
            # Background cycles may alert; practice requests require an explicit drill.
            evidence = self.detector.observe(row, at, "", config["templates"])
            if evidence:
                row["incident"] = incident(uuid4().hex, evidence)
            return
        with self.runtime.atomic():
            run, trial = self.lab.active()
            if not run or not run["started"] or at < run["started"]:
                return
            if ref == run["id"] and (ref, event) != self.previous:
                self.feedback(run, trial, event, row, at)
            elif token == run["id"] and not run["detected"]:
                if trial and "adaptive" in trial:
                    self.adapt(run, trial, row, at, config["templates"])
                elif run["scenario"] in FAULTS:
                    templates = {trial["kind"]: trial["rule"]} if trial else config["templates"]
                    evidence = self.detector.observe(row, at, event, templates)
                    if evidence:
                        self.detect(run, trial, row, at, evidence)

    def detect(self, run, trial, row, at, evidence):
        token = run["id"]
        self.runtime.mark(token, detected=at)
        row["incident"] = incident(token, evidence)
        if not trial:
            return
        trial.update(evidence=evidence)
        if trial["action"]:
            if not connected(self.runtime, self.site, at) or not permitted(
                self.lab.policy(at), trial["action"], trial["mode"], at
            ):
                self.lab.finish(token, trial, at, "blocked")
                return
            if trial["mode"] == "auto":
                trial["requested"] = at
            elif trial["mode"] == "manual":
                trial["deadline"] = at + CONFIRM_MS
        self.lab.record(token, trial)

    def feedback(self, run, trial, event, row, at):
        token = run["id"]
        if run["scenario"] == "reference":
            if event == "chipping":
                row["incident"] = dict(
                    ref=token,
                    category="chipping",
                    source="固定样例",
                    policy="SIM-01",
                    detail="样例注入 · 非算法识别",
                )
        elif not (
            trial
            and trial.get("requested")
            and run["decision"] == "accepted"
            and run["acknowledged"]
            and at > run["acknowledged"]
        ):
            return
        if event in ("moving", "stopped", "held"):
            state = "moving" if event == "held" else event
            row["feedback"] = dict(ref=token, source="虚拟机床独立反馈", state=state)
            self.runtime.mark(token, **{state: at})
            if (
                trial
                and row.get("feedMmMin") == 0
                and (
                    (trial["action"] == "hold" and event == "held" and row.get("rpm", 0) > 0)
                    or (trial["action"] == "stop" and event == "stopped" and row.get("rpm") == 0)
                )
            ):
                trial["verified"] = at
                self.lab.record(token, trial)
        self.previous = (token, event)

    def adapt(self, run, trial, row, at, templates):
        settings = trial["adaptive"]
        token = run["id"]
        if not permitted(self.lab.policy(at), "adaptive", "manual", at):
            self.lab.finish(token, trial, at, "revoked")
            return
        load, feed = row.get("loadPct"), row.get("feedMmMin")
        if row.get("alarm") or row.get("state") != "running" or not row.get("rpm") or load is None:
            self.lab.finish(token, trial, at, "gap")
            return
        observed = None if feed is None else round(100 * feed / MACHINES[self.site.name].cycle.feed)
        # Only the selected exercise may issue its simulated request. A separate
        # alarm ends this round without chaining another action or restarting.
        if evidence := self.detector.observe(row, at, "", templates):
            self.runtime.mark(token, detected=at)
            row["incident"] = incident(token, evidence)
            trial["points"].append([at, load, None, observed])
            trial.update(guardTrip=evidence["kind"], evidence=evidence)
            self.lab.finish(token, trial, at, "guard")
            return
        expected = trial.get("next", 100)
        trial["observed"] = at
        if observed != expected:
            trial["points"].append([at, load, None, observed])
            if at - trial.setdefault("mismatch", at) >= 2000:
                self.lab.finish(token, trial, at, "timeout")
                return
        else:
            trial.pop("mismatch", None)
            suggested = max(settings["floor"], 100 - max(0, round(load - settings["target"])))
            trial["next"] = suggested
            trial["points"].append([at, load, suggested, observed])
        self.lab.record(token, trial)
