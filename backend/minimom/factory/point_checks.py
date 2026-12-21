"""Manual, scope-bound comparison. A record cannot activate a channel or authorize writes."""

from typing import Annotated, Literal

from pydantic import Field
from sqlalchemy import select

from ..mdc.profiles import FIELDS, LABELS, PROTOCOLS, UNITS
from ..mdc.runtime import millis
from .context import Action, Job, iso
from .fields import Id, Name, ensure
from .observations import status
from .tables import MachineChannel, MachineSample, PointCheck

# No program text, blocks or alarm details in long-lived evidence or manual entries.
CHECKS = tuple(k for k in FIELDS if k not in {"program", "block", "alarm", "tool"})


def provenance(sample, site):
    mapping = (sample or {}).get("mapping")
    if not mapping:
        return {"kind": "sim" if site and site.simulated else "unknown", "mapping": None}
    kind, protocol, protection, _ = mapping.split("-")
    if site and site.mapping != mapping:
        kind = "changed"
    return {
        "kind": kind,
        "mapping": mapping,
        "protocol": PROTOCOLS[protocol],
        "protected": protection == "protected",
    }


async def recent(db, channel):
    rows = await db.scalars(
        select(PointCheck)
        .where(PointCheck.channel_id == channel.id, PointCheck.workshop_id == channel.workshop_id)
        .order_by(PointCheck.revision.desc())
        .limit(5)
    )
    return [
        {**row.evidence, "operator": row.operator_name, "at": iso(row.recorded_at), "id": row.id}
        for row in rows
    ]


class ReviewPoints(Action):
    right = "devices.configure"
    kind: Literal["device.check"]
    stationId: Id
    channelId: Id
    mapping: Id
    seq: Annotated[int, Field(ge=0, le=9007199254740991)]
    comparisons: Annotated[dict[str, Literal["match", "different"]], Field(min_length=1, max_length=7)]
    note: Name

    async def execute(self, job: Job):
        station = await job.station(self.stationId)
        job.actor.at_station(station.id).require("stations.read", job.shop)
        channel = await job.db.scalar(
            select(MachineChannel)
            .where(
                MachineChannel.workshop_id == job.shop,
                MachineChannel.active_station == station.id,
                MachineChannel.area_id == station.area_id,
                MachineChannel.id == self.channelId,
            )
            .with_for_update()
        )
        ensure(channel, "channel_closed")
        site = (job.mdc or {}).get(channel.id)
        if site and not site.matches(channel):
            site = None
        at = millis()
        latest = channel.last_sample
        source = provenance(latest, site)
        ensure(source["kind"] in ("sim", "edge") and source["mapping"] == self.mapping, "mapping_changed")
        ensure(status(latest, channel.stale_seconds, at)["quality"] == "valid", "point_sample_stale")
        row = await job.db.get(MachineSample, (channel.id, self.seq))
        ensure(
            row
            and -2000 <= at - row.captured_ms <= 300_000
            and row.sample.get("mapping") == self.mapping
            and row.sample["state"] in ("running", "idle", "alarm"),
            "point_sample_stale",
        )
        fields = {k for k in CHECKS if k in row.sample and (not site or k in site.points)}
        ensure("state" in self.comparisons and self.comparisons.keys() <= fields, "invalid_comparison", 422)
        # Check freshness and interruptions across the frozen frame and its immediate predecessors.
        frames = (
            await job.db.execute(
                select(MachineSample.captured_ms, MachineSample.sample)
                .where(
                    MachineSample.channel_id == channel.id,
                    MachineSample.captured_ms <= row.captured_ms,
                    MachineSample.captured_ms >= row.captured_ms - 15 * 60_000,
                )
                .order_by(MachineSample.captured_ms.desc())
                .limit(120)
            )
        ).all()
        stamps = [stamp for stamp, _ in frames]
        gaps = [a - b for a, b in zip(stamps, stamps[1:], strict=False)]
        checked = [
            {
                "key": k,
                "name": LABELS[k],
                "unit": UNITS.get(k, ""),
                "value": row.sample[k],
                "result": self.comparisons.get(k, "unchecked"),
            }
            for k in CHECKS
            if k in fields
        ]
        evidence = {
            **source,
            "station": station.code,
            "seq": row.seq,
            "capturedAt": row.sample["capturedAt"],
            "receivedLagMs": row.received_ms - row.captured_ms,
            "points": checked,
            "note": self.note,
            "frames": len(frames),
            "maxGapMs": max(gaps, default=None),
            "gaps": sum(d >= channel.stale_seconds * 1000 for d in gaps),
            "offline": sum(s["state"] == "offline" for _, s in frames),
            "changed": any(s.get("mapping") != self.mapping for _, s in frames),
        }
        verdict = (
            "发现偏差"
            if "different" in self.comparisons.values()
            else "已核对所选项"
            if source["kind"] == "edge"
            else "模拟核对"
        )
        record = await job.put(
            PointCheck(
                workshop_id=job.shop,
                channel_id=channel.id,
                revision=job.revision,
                operator_id=job.actor.person_id,
                operator_name=job.actor.name,
                evidence=evidence,
            )
        )
        return (
            record.id,
            f"{station.code} · {'模拟' if source['kind'] == 'sim' else '网关'}点位核对 · {verdict}",
        )
