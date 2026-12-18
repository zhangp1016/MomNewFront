"""Emit one synthetic lathe cycle to stdout. No connection, credentials or machine I/O."""

import json
import time
from datetime import UTC, datetime
from pathlib import Path


def records():
    fixture = Path(__file__).with_name("device-lathe-cycle.json")
    rows = json.loads(fixture.read_text(encoding="utf-8"))["samples"]
    baseline = datetime.fromisoformat(rows[0]["capturedAt"])
    start = datetime.now(UTC)
    tick = time.monotonic()
    run = int(start.timestamp() * 1000)
    for row in rows:
        offset = datetime.fromisoformat(row["capturedAt"]) - baseline
        # Keep the silence in the recording. Never fill a missing interval with a zero.
        time.sleep(max(0.0, tick + offset.total_seconds() - time.monotonic()))
        row["capturedAt"] = (start + offset).isoformat(timespec="milliseconds")
        row["seq"] += run
        evidence = row.get("incident") or row.get("feedback")
        if evidence:
            evidence["ref"] = f"{run}-{evidence['ref']}"
        yield row


if __name__ == "__main__":
    for sample in records():
        print(json.dumps(sample, separators=(",", ":")), flush=True)
