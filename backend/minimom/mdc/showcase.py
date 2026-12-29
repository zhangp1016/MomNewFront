"""Opt-in link for the Xingqiao virtual shop floor.

Only the loopback simulator calls this. The collector, detector, job records and
physical channels have no access to this switch. No program content is read and
no task is advanced. A missing or ambiguous binding produces an offline sample.
"""

import json
import logging
import re
import sqlite3
from contextlib import closing

from .lab import REFITTED
from .profiles import PROTOCOLS

LOG = logging.getLogger(__name__)
PROFILE = "xingqiao-v1"
PROGRAM = re.compile(r"HX-[A-Z]-[0-9]{3}-[A-Z](?:-R[0-9]+)?-OP[12]0-(O[0-9]{5})\.nc")

QUERY = """
SELECT c.id AS channel, c.asset_id AS asset, s.id AS station, s.code AS name, c.source,
       t.id AS task, t.state, t.done, b.first_article, b.technical_hold, f.name AS filename,
       final.id AS finished, final.done AS finished_done,
       json_extract(c.last_sample,'$.counter') AS counter,
       json_extract(c.last_sample,'$.mapping') AS mapping,
       -- During a simulator restart the most recent sample can be offline.
       -- Seek back only on first sight of this channel, never on ordinary ticks.
       CASE WHEN seen.key IS NULL AND NOT coalesce(json_extract(c.last_sample,'$.counter'),0)
            AND json_extract(c.last_sample,'$.mapping') LIKE 'sim-%' THEN (
           SELECT json_extract(m.sample,'$.counter') FROM machine_samples m
           WHERE m.channel_id=c.id AND json_extract(m.sample,'$.counter')>0
             AND json_extract(m.sample,'$.mapping')=json_extract(c.last_sample,'$.mapping')
           ORDER BY m.captured_ms DESC LIMIT 1
       ) END AS restored
FROM machine_channels c
JOIN stations s ON s.id=c.active_station AND c.station_id=s.id AND s.active AND s.workshop_id=c.workshop_id
JOIN assets a ON a.id=c.asset_id AND a.station_id=s.id AND a.workshop_id=c.workshop_id AND a.active
LEFT JOIN tasks t ON t.station_id=s.id AND t.state IN ('running','blocked') AND t.workshop_id=c.workshop_id
LEFT JOIN json_each(:observed) AS seen ON seen.key=c.id
LEFT JOIN tasks AS final ON final.id=seen.value AND final.station_id=s.id
  AND final.workshop_id=c.workshop_id AND final.state='completed'
LEFT JOIN batches b ON b.id=t.batch_id AND b.workshop_id=c.workshop_id
LEFT JOIN process_versions v ON v.id=b.version_id AND v.workshop_id=c.workshop_id
LEFT JOIN file_revisions f ON f.workshop_id=c.workshop_id AND f.kind='program' AND f.id=(
    SELECT value FROM json_each(v.operations,'$['||t.sequence||'].fileIds') d
    JOIN file_revisions r ON r.id=d.value AND r.kind='program' AND r.workshop_id=c.workshop_id
    LIMIT 1
)
WHERE c.workshop_id='main' AND c.revoked_at IS NULL AND c.serial=s.code
  AND EXISTS(SELECT 1 FROM business_changes WHERE workshop_id='main' AND action='showcase.install')
  AND EXISTS(SELECT 1 FROM factories WHERE id='main' AND name='星桥精密')
"""


class Demonstrator:
    def __init__(self, path, tools):
        self.path = path
        self.tools = tools
        self.second = None
        self.records = {}
        self.counters = {}
        self.failed = False

    @classmethod
    def load(cls, directory):
        switch = directory / "showcase.json"
        if not switch.exists():
            return None
        options = json.loads(switch.read_text(encoding="utf8"))
        tools = options.get("tools")
        if (
            options.get("profile") != PROFILE
            or not isinstance(tools, dict)
            or not all(
                re.fullmatch(r"O[0-9]{5}", key) and isinstance(val, str) and re.fullmatch(r"T[0-9]{2,4}", val)
                for key, val in tools.items()
            )
        ):
            raise ValueError("Invalid virtual Xingqiao profile")
        return cls(directory.parent / "minimom.sqlite3", tools)

    def read(self, second):
        # All OPC UA endpoints and the MTConnect adapter share one short-lived
        # snapshot per tick. Do not pin the WAL or hold an old DB across restores.
        if self.second == second:
            return
        self.second = second
        self.records.clear()
        try:
            # Allow brief contention with the ten writers while keeping the
            # deadline well below the one-second tick. Never replay stale rows.
            with closing(
                sqlite3.connect(self.path.resolve().as_uri() + "?mode=ro", uri=True, timeout=0.15)
            ) as db:
                db.row_factory = sqlite3.Row
                db.execute("PRAGMA query_only=ON")
                observed = {channel: task for channel, (task, _, _) in self.counters.items()}
                for row in db.execute(QUERY, {"observed": json.dumps(observed)}):
                    key = row["channel"]
                    self.records[key] = row if key not in self.records else None
            self.failed = False
        except (sqlite3.Error, OSError) as exc:
            self.records.clear()
            if not self.failed:
                LOG.warning(
                    "Virtual factory snapshot unavailable (%s). Virtual channels offline.",
                    getattr(exc, "sqlite_errorname", type(exc).__name__),
                )
            self.failed = True

    def frame(self, source, second, cycle):
        if not source.simulated or source.factory != "main" or source.name not in REFITTED:
            return {"state": "offline"}
        self.read(second)
        row = self.records.get(source.channel)
        if (
            not row
            or (row["asset"], row["station"], row["name"]) != (source.asset, source.station, source.name)
            or row["source"] != "模拟采集 · " + PROTOCOLS[source.protocol]
        ):
            return {"state": "offline"}
        # Carry forward the machine counter. Increment only as more pieces are
        # reported on this operation, never on idle loops, restarts or corrections.
        task, done = row["task"], row["done"] or 0
        counter = row["counter"] or 0
        prev = self.counters.get(source.channel)
        if prev:
            counter = max(counter, prev[2])
            if task and task == prev[0]:
                counter += max(0, done - prev[1])
                done = max(done, prev[1])
            elif prev[0] and row["finished"] == prev[0]:
                # The final report removes the previous job from the active set.
                # Count its last increment once, even if another job has started.
                counter += max(0, row["finished_done"] - prev[1])
        elif row["restored"] and row["mapping"] == source.mapping:
            counter = row["restored"]
        self.counters[source.channel] = (task, done, counter)
        data = dict(state="idle", mode="auto", rpm=0, loadPct=0, feedMmMin=0, powerKw=0, counter=counter)
        if not task:
            return data
        if match := PROGRAM.fullmatch(row["filename"] or ""):
            number = match[1]
            data["program"] = number
            if number in self.tools:
                data["tool"] = self.tools[number]
        if row["state"] == "blocked" or row["technical_hold"]:
            data.update(
                state="alarm",
                alarm="模拟暂停 · 待现场复核" if not row["technical_hold"] else "模拟暂停 · 工艺待复核",
            )
            return data
        if row["first_article"] == "pending" and row["done"]:
            return data
        # Unknown filenames are never forwarded (a customer filename could be
        # sensitive). Never substitute the independent lab's canned O number.
        return {
            **{k: v for k, v in cycle.items() if k != "program"},
            **{k: v for k, v in data.items() if k in ("counter", "program", "tool")},
        }
