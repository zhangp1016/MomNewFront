"""Correlated machine cycles. Output goes to protocol servers only, never to the MOM API."""

import json
import math
from functools import lru_cache

from ..config import BACKEND
from .guard_store import Lab, connected, permitted
from .lab import MACHINES

CYCLES = {name: spec.cycle for name, spec in MACHINES.items()}

# (seconds, state, mode, optional controller message) before the next part.
# These are read-only simulated signals, independent of MOM task transitions,
# guard incidents and the explicitly authorised test runs below.
SETUPS = {
    "TC-03": ((15, "idle", "manual", None),),
    "TC-04": ((50, "idle", "manual", None), (22, "idle", "jog", None)),
    "TC-05": ((18, "idle", "mdi", None),),
    "VMC-04": ((30, "idle", "edit", None), (42, "idle", "jog", None)),
    "VMC-05": ((38, "alarm", "auto", "C204 冷却液液位低"), (12, "idle", "manual", None)),
    "VMC-06": ((9, "idle", "manual", None),),
}


def production(machine, second, *, linked=False):
    duration, shift, rpm, feed, load, tools, program = CYCLES[machine]
    cycle, offset = divmod(int(second) + shift, duration)
    setups = SETUPS.get(machine, ())
    if linked and machine == "VMC-05":
        # The demonstration follows the actual pause/resume of this virtual
        # task. Do not replay the independent lab's periodic overload exercise.
        setups = ()
        load = 48
    for seconds, state, mode, alarm in setups:
        if offset < seconds:
            setup = dict(
                state=state,
                mode=mode,
                rpm=0,
                loadPct=0,
                powerKw=0,
                feedMmMin=0,
                program=program,
                tool=tools[-1],
                counter=max(0, 100 + cycle),
            )
            if alarm:
                setup["alarm"] = alarm
            return setup
        offset -= seconds
        duration -= seconds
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
        powerKw=round(resistance * (0.079 if MACHINES[machine].kind == "lathe" else 0.12), 2),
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


def signal(source, runtime, at, demonstrator=None):
    seconds = max(0, at // 1000 - runtime.epoch)
    machine = source.name
    run = runtime.current(source.channel, at)
    row = production(machine, seconds, linked=demonstrator is not None and not run)
    if not run:
        return demonstrator.frame(source, at // 1000, row) if demonstrator is not None else row
    elapsed = max(0, (at - run["started"]) // 1000)
    scenario = run["scenario"]
    token = run["id"]
    if scenario not in ("production", "missing", "offline", "reference"):
        lab = Lab(runtime, source)
        with runtime.atomic():
            current, trial = lab.active()
            if not current or current["id"] != token:
                return row
            return exercise(lab, current, trial, row, seconds, elapsed, at)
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
    return row


def exercise(lab, run, trial, normal, seconds, elapsed, at):
    """Emit only virtual signals. A fault selection itself is never a control request."""
    token, kind = run["id"], run["scenario"]
    if trial and trial["action"]:
        if not trial.get("disarmed") and not permitted(lab.policy(at), trial["action"], trial["mode"], at):
            lab.disarm(run, trial, at, "revoked")
            if not trial.get("disarmed"):
                return normal
        if not connected(lab.rt, lab.site, at):
            lab.finish(token, trial, at, "gap")
            return normal
    machine = lab.site.name
    duration, shift, *_ = CYCLES[machine]
    row = production(machine, duration + duration // 4 - shift)
    row.update(counter=production(machine, seconds - elapsed)["counter"], experiment=token)
    if kind == "adaptive":
        if not trial:
            lab.rt.mark(token, decision="cancelled", finished=at)
            return normal
        return adaptive_frame(lab, run, trial, row, normal, elapsed, at)

    # Separate lab-only feature points from the normal 1 Hz spindle load.
    row["loadPct"] = (40, 42, 38, 40)[elapsed % 4]
    if kind == "wear":
        piece = elapsed // 3
        row.update(event=f"piece{piece}", loadPct=40 if not piece else 53 + piece)
    elif kind in ("chipping", "reject", "timeout"):
        row["event"] = f"impact{45 + elapsed % 4 if elapsed >= 4 else 6}"
    elif elapsed >= 4:
        row["loadPct"] = (12, 7, 5, 6)[elapsed % 4] if kind == "breakage" else 91 + elapsed % 5
    row["powerKw"] = round(row["loadPct"] * 0.105, 2)
    if not run["detected"]:
        if elapsed >= (25 if kind == "wear" else 15):
            lab.rt.mark(token, finished=at, decision="not_detected")
            return normal
        return row
    if not trial or not trial["action"]:
        if at - run["detected"] >= 2000:
            lab.rt.mark(token, finished=at, decision="alert")
            return normal
        return row
    if not trial.get("requested"):
        if at >= trial["deadline"]:
            lab.finish(token, trial, at, "expired")
            return normal
        return row
    age = at - trial["requested"]
    if age <= 0:
        return row
    if trial["response"] == "timeout":
        if age >= 8000:
            lab.finish(token, trial, at, "timeout")
            return normal
        return row
    if trial["response"] == "reject":
        lab.rt.mark(token, acknowledged=at)
        lab.finish(token, trial, at, "rejected")
        return normal
    if not run["acknowledged"]:
        lab.rt.mark(token, acknowledged=at, decision="accepted")
        return row
    if age >= 10000:
        lab.finish(token, trial, at, "verified" if trial.get("verified") else "unconfirmed")
        return normal
    if trial["response"] != "ack":
        hold = trial["action"] == "hold"
        moving = hold or at - run["acknowledged"] < 4000
        row.update(
            state="alarm",
            alarm="模拟进给保持" if hold else "模拟受控停止",
            rpm=row["rpm"] if hold else 320 if moving else 0,
            feedMmMin=0,
            loadPct=7 if moving else 0,
            powerKw=0.8 if moving else 0,
            event="held" if hold else "moving" if moving else "stopped",
            eventRef=token,
        )
    return row


def adaptive_frame(lab, run, trial, row, normal, elapsed, at):
    settings = trial["adaptive"]
    condition = settings["condition"]
    if elapsed >= 20:
        lab.finish(run["id"], trial, at, "complete")
        return normal
    if elapsed >= 8 and condition in ("alarm", "gap"):
        if condition == "alarm":
            row.update(state="alarm", alarm="联调报警", feedMmMin=0)
        else:
            row.pop("loadPct", None)
        lab.finish(run["id"], trial, at, condition)
        return row
    if at - trial.get("observed", run["started"]) > 3200:
        lab.finish(run["id"], trial, at, "gap")
        return normal
    ratio = trial.get("next", 100)
    if condition == "timeout" and elapsed >= 7:
        # Keep sending observations but withhold the feedback point.
        row.pop("feedMmMin", None)
    else:
        row["feedMmMin"] = round(row["feedMmMin"] * ratio / 100, 2)
    peak = 84 if condition == "high" else 66
    demand = 44 if condition == "stable" else min(peak, 42 + 4 * elapsed)
    load = round(demand * ratio / 100 + 2 * math.sin(elapsed), 1)
    row.update(loadPct=load, powerKw=round(load * 0.105, 2))
    return row
