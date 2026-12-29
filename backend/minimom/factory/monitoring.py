"""Human verification and source-reported monitor incidents, independent of task/quality state."""

from typing import Literal

from sqlalchemy import select

from .context import Action, Job, iso
from .fields import Id, Name, ensure
from .observations import Incident, status, time_ms, timestamp
from .tables import Asset, MachineChannel, MonitorCase, Resource, Task, now


async def installed(db, station):
    return await db.scalar(
        select(Asset)
        .join(Resource)
        .where(
            Asset.workshop_id == station.workshop_id,
            Asset.active,
            Asset.area_id == station.area_id,
            Asset.station_id == station.id,
            Resource.active,
            Resource.kind == "machine",
        )
    )


def entry(job, action, note):
    return {
        "action": action,
        "who": job.actor.name,
        "actorId": job.actor.person_id,
        "at": iso(now()),
        "note": note,
    }


async def monitor_sample(db, channel, sample, received_ms):
    """An event reference is unique per installation. Never infer a task from a station."""
    alert = sample.get("incident")
    signal = sample.get("feedback")
    if not (alert or signal):
        return
    ref = (alert or signal)["ref"]
    case = await db.scalar(
        select(MonitorCase)
        .where(MonitorCase.channel_id == channel.id, MonitorCase.event_ref == ref)
        .with_for_update()
    )
    if alert:
        if case:
            original = case.evidence["sample"]["incident"]
            ensure(
                all(original[k] == alert[k] for k in ("category", "source", "policy")), "incident_conflict"
            )
            return
        db.add(
            MonitorCase(
                workshop_id=channel.workshop_id,
                channel_id=channel.id,
                station_id=channel.station_id,
                asset_id=channel.asset_id,
                category=alert["category"],
                state="open",
                event_ref=ref,
                evidence={"sample": sample, "source": channel.source, "receivedAt": timestamp(received_ms)},
                events=[],
            )
        )
        await db.flush()
        return
    # Unknown/early feedback never becomes a stop confirmation. Keep the raw sample for diagnosis.
    if not case or case.state == "closed":
        return
    at = time_ms(sample["capturedAt"])
    if at <= time_ms(case.evidence["sample"]["capturedAt"]) or (
        case.feedback and at <= time_ms(case.feedback["capturedAt"])
    ):
        return
    previous = case.feedback
    case.feedback = {
        **signal,
        "seq": sample["seq"],
        "capturedAt": sample["capturedAt"],
        "receivedAt": timestamp(received_ms),
        "contradiction": signal["state"] == "stopped"
        and (
            sample["state"] == "running" or (sample.get("rpm") or 0) > 0 or (sample.get("feedMmMin") or 0) > 0
        ),
    }
    # Retain the first contradictory observation even after a later update or sample pruning.
    if case.feedback["contradiction"] and "conflict" not in case.evidence:
        case.evidence = {**case.evidence, "conflict": case.feedback}
    if previous and (previous["state"] != signal["state"] or previous["source"] != signal["source"]):
        changes = case.evidence.get("feedbackChanges", [])
        case.evidence = {**case.evidence, "feedbackChanges": [*changes[-15:], previous]}


class ReportCase(Action):
    right = "guard.report"
    kind: Literal["guard.report"]
    stationId: Id
    category: Incident
    taskId: Id | None = None
    note: Name

    async def execute(self, job: Job):
        station = await job.station(self.stationId)
        ensure(station.kind not in ("qc", "manual"), "machine_required")
        machine = await installed(job.db, station)
        if self.taskId:
            task = await job.get(Task, self.taskId)
            ensure(task.station_id == station.id and task.state in {"running", "blocked"}, "wrong_station")
        evidence = {"source": "现场上报"}
        channel = await job.db.scalar(
            select(MachineChannel)
            .where(MachineChannel.workshop_id == job.shop, MachineChannel.active_station == station.id)
            .with_for_update(read=True)
        )
        if (
            channel
            and machine
            and channel.asset_id == machine.id
            and status(channel.last_sample, channel.stale_seconds, now() * 1000)["quality"] == "valid"
        ):
            # This is nearby context, never a sensor-confirmed cause or an automatically assigned batch.
            evidence["atReport"] = {
                key: value
                for key, value in channel.last_sample.items()
                if key not in {"incident", "feedback"}
            }
        item = await job.put(
            MonitorCase(
                channel_id=channel.id if channel else None,
                workshop_id=job.shop,
                station_id=station.id,
                task_id=self.taskId,
                asset_id=machine.id if machine else None,
                category=self.category,
                state="open",
                evidence=evidence,
                events=[entry(job, "report", self.note)],
            )
        )
        return item.id, f"{station.code} · 上报监护事件"


class ReviewCase(Action):
    right = "guard.review"
    kind: Literal["guard.act"]
    id: Id
    action: Literal["request", "verify", "close", "reopen"]
    note: Name
    finding: Literal["breakage", "chipping", "other", "false_alarm"] | None = None
    taskId: Id | None = None

    async def execute(self, job: Job):
        row = await job.db.scalar(
            select(MonitorCase)
            .where(MonitorCase.id == self.id, MonitorCase.workshop_id == job.shop)
            .with_for_update()
        )
        ensure(row, "not_found", 404)
        station = await job.station(row.station_id, active=False)
        transitions = {
            ("open", "request"): "requested",
            ("requested", "verify"): "verified",
            ("verified", "close"): "closed",
            ("verified", "reopen"): "open",
            ("closed", "reopen"): "open",
        }
        target = transitions.get((row.state, self.action))
        ensure(target, "invalid_state")
        if self.taskId:
            task = await job.get(Task, self.taskId)
            ensure(
                task.station_id == station.id
                and task.state not in {"ready", "waiting"}
                and not row.task_id
                and self.action in {"request", "verify"},
                "wrong_station",
            )
            row.task_id = task.id
        row.state = target
        result = entry(job, self.action, self.note)
        if self.finding:
            ensure(self.action == "verify", "invalid_state")
            result["finding"] = self.finding
        row.events = [*row.events, result]
        return row.id, f"{station.code} · 监护事件 · " + {
            "request": "请求现场核验",
            "verify": "登记人工结论",
            "close": "归档",
            "reopen": "重新核查",
        }[self.action]


def visible_sample(actor, sample):
    if not sample or "engineering.read" in actor.grants:
        return sample
    return {k: v for k, v in sample.items() if k not in {"program", "block"}}


async def incidents(db, actor, station_id, channel, at_ms):
    rows = await db.scalars(
        select(MonitorCase)
        .where(MonitorCase.workshop_id == actor.workshop_id, MonitorCase.station_id == station_id)
        .order_by((MonitorCase.state == "closed").asc(), MonitorCase.opened_at.desc(), MonitorCase.id)
        .limit(50)
    )
    result = []
    for case in rows:
        evidence = dict(case.evidence)
        for key in ("sample", "atReport"):
            if key in evidence:
                evidence[key] = visible_sample(actor, evidence[key])
        feedback = case.feedback
        if feedback:
            fresh = bool(
                channel
                and case.channel_id == channel.id
                and at_ms - time_ms(feedback["capturedAt"]) < 1000 * channel.stale_seconds
                and channel.last_sample
                and channel.last_sample["state"] not in {"offline", "unknown"}
            )
            feedback = {**feedback, "fresh": fresh}
        result.append(
            {
                "id": case.id,
                "ref": case.event_ref,
                "category": case.category,
                "state": case.state,
                "assetId": case.asset_id,
                "taskId": case.task_id,
                "openedAt": iso(case.opened_at),
                "canReplay": bool(
                    channel
                    and channel.id == case.channel_id
                    and (evidence.get("sample") or evidence.get("atReport"))
                ),
                "evidence": evidence,
                "feedback": feedback,
                "events": case.events,
            }
        )
    return result
