"""Correlated machine cycles. Output goes to protocol servers only, never to the MOM API."""

import json
import math
from functools import lru_cache

from ..config import BACKEND

# cycle seconds, phase shift, nominal rpm, feed, load, tool sequence, program
CYCLES = {
    "SIM-01": (58, 0, 3600, 620, 43, ("T06", "T09"), "O4201"),
    "SIM-02": (87, 26, 5100, 890, 49, ("T12", "T14"), "O4202"),
    "SIM-03": (43, 13, 1850, 265, 37, ("T0101", "T0303"), "O4203"),
}


def production(machine, second):
    duration, shift, rpm, feed, load, tools, program = CYCLES[machine]
    cycle, offset = divmod(int(second) + shift, duration)
    fraction = offset / duration
    step = next(i for i, stop in enumerate((0.08, 0.14, 0.47, 0.53, 0.6, 0.9, 0.95, 1)) if fraction < stop)
    turn = (0, 0.65, 1, 0, 0.7, 1.25, 0.3, 0)[step]
    cutting = step in (2, 5)
    speed = round(rpm * turn)
    advance = (feed if step == 2 else round(feed * 0.60)) if cutting else 0
    wave = 3 * math.sin(offset * 0.73) + 1.6 * math.sin(cycle * 0.81) + 2 * math.cos(offset * 0.37)
    resistance = round(load * (1 if step == 2 else 0.68) + wave, 1) if cutting else (9 if turn else 0)
    return dict(
        state="idle" if step in (0, 7) else "running",
        mode="auto",
        rpm=speed,
        loadPct=resistance,
        powerKw=round(resistance * (0.12 if machine != "SIM-03" else 0.079), 2),
        feedMmMin=advance,
        program=program,
        block=f"N{(step + 1) * 10:04d}",
        tool=tools[int(step >= 4)],
        counter=max(0, 100 + cycle + int(step == 7)),
    )


@lru_cache
def fixture():
    file = BACKEND / "examples" / "device-lathe-cycle.json"
    return {s["seq"]: s for s in json.loads(file.read_text())["samples"]}


def reference(second, ref):
    original = fixture().get(second)
    if original is None:
        return None
    row = {k: v for k, v in original.items() if k not in ("capturedAt", "seq", "incident", "feedback")}
    if "incident" in original:
        row.update(event="chipping", eventRef=ref)
    elif "feedback" in original:
        row.update(event=original["feedback"]["state"], eventRef=ref)
    return row


def signal(source, runtime, at):
    seconds = max(0, at // 1000 - runtime.epoch)
    machine = source.name
    row = production(machine, seconds)
    run = runtime.current(source.channel, at)
    if not run:
        return row
    elapsed = max(0, (at - run["started"]) // 1000)
    scenario = run["scenario"]
    token = run["id"]
    limit = {"production": 0, "missing": 9, "offline": 9, "reference": 81}.get(scenario, 19)
    if elapsed >= limit:
        runtime.mark(
            token,
            finished=at,
            decision=run["decision"]
            or (
                "complete"
                if scenario in ("production", "reference", "missing", "offline")
                else "not_detected"
            ),
        )
        return row
    if scenario == "reference":
        # Keep the fixture's counter increments without resetting this machine's counter.
        sample = reference(elapsed, token)
        if sample and "counter" in sample:
            sample["counter"] += production(machine, seconds - elapsed)["counter"] - 100
        return sample
    if scenario == "offline":
        return {"state": "offline"}
    if scenario == "missing":
        row.pop("loadPct", None)
        return row
    # Drive a stable cutting phase. Only the physical signals carry the anomaly;
    # the detection rule is not given the selected scenario or the injection time.
    piece = production(machine, seconds - elapsed)["counter"]
    duration, shift, *_ = CYCLES[machine]
    row = production(machine, duration + duration // 4 - shift)
    row.update(counter=piece, experiment=token)
    if 4 <= elapsed < 8:
        row["loadPct"] = 2 if scenario == "breakage" else 92 + elapsed % 3
        row["powerKw"] = round(row["loadPct"] * 0.105, 2)
    if run["detected"] and at > run["detected"]:
        if scenario == "timeout":
            if at - run["detected"] >= 8000:
                runtime.mark(token, decision="timeout")
        elif scenario == "reject":
            runtime.mark(token, decision="rejected", acknowledged=at)
        else:
            if not run["acknowledged"]:
                runtime.mark(token, acknowledged=at, decision="accepted")
            lag = at - (run["acknowledged"] or at)
            if lag >= 1000:
                moving = lag < 4000
                row.update(
                    state="alarm",
                    alarm="模拟监护 · 等待复核",
                    rpm=320 if moving else 0,
                    feedMmMin=0,
                    loadPct=7 if moving else 0,
                    powerKw=0.8 if moving else 0,
                    event="moving" if moving else "stopped",
                    eventRef=token,
                )
    return row
