"""MTConnect XML probe/current/sample cursor. Never confuse Agent sequences with MOM IDs."""

import asyncio
from datetime import datetime

import httpx
from defusedxml import ElementTree

from .runtime import millis
from .transport import https_options


async def document(client, path, params=None):
    async with client.stream("GET", path, params=params) as res:
        res.raise_for_status()
        if res.headers.get("content-encoding", "identity") != "identity":
            raise ValueError("unexpected encoding")
        raw = bytearray()
        async for part in res.aiter_bytes():
            raw.extend(part)
            if len(raw) > 2_097_152:
                raise ValueError("oversize agent response")
    root = ElementTree.fromstring(bytes(raw), forbid_dtd=True)
    header = root.find("{*}Header")
    if header is None or root.tag.endswith("MTConnectError"):
        raise ValueError("invalid MTConnect document")
    return root, header.attrib


def mapping(root, source):
    devices = [
        d
        for d in root.findall(".//{*}Device")
        if not source.device or source.device in (d.get("uuid"), d.get("name"))
    ]
    if len(devices) != 1:
        raise ValueError("expected one matching device")
    fields = {}
    for item in devices[0].findall(".//{*}DataItem"):
        item_id = item.attrib["id"]
        for name, code in source.points.items():
            if code in (item.get("id"), item.get("name")):
                if item_id in fields or name in fields.values():
                    raise ValueError("ambiguous MTConnect point")
                fields[item_id] = name
        if item.get("type") == "AVAILABILITY":
            fields[item_id] = "availability"
    if "state" not in fields.values() or ("tick" in source.points and "tick" not in fields.values()):
        raise ValueError("missing execution or clock")
    return fields


def decode(root, fields, snapshot, *, baseline=False, max_age=None, observed=None):
    items = sorted(
        (el for el in root.iter() if el.get("dataItemId") in fields),
        key=lambda el: int(el.attrib["sequence"]),
    )
    if observed is None:
        observed = {}
    ticked = "tick" in fields.values()
    now = millis()

    def fresh():
        if not max_age:
            return snapshot.copy()
        # /sample need not repeat unchanged fields. Recheck their age on every emission.
        return {
            k: v
            for k, v in snapshot.items()
            if k == "availability" or k in observed and -2 <= now / 1000 - observed[k] <= max_age
        }

    frames = []
    for el in items:
        field = fields[el.attrib["dataItemId"]]
        value = el.text or "UNAVAILABLE"
        if max_age:
            observed.pop(field, None)
            if stamp := el.get("timestamp"):
                dt = datetime.fromisoformat(stamp)
                if dt.tzinfo:
                    observed[field] = dt.timestamp()
        if value == "UNAVAILABLE" and field != "availability":
            snapshot.pop(field, None)
        else:
            snapshot[field] = value
        if field == "tick" and not baseline and "tick" in (row := fresh()):
            frames.append((int(value), row))
    if ticked and baseline and "tick" in (row := fresh()):
        frames.append((int(row["tick"]), row))
    if not ticked:
        frames.append((now, fresh()))
    return frames


async def stream(source):
    path = source.endpoint.rstrip("/") + "/" + (source.device + "/" if source.device else "")
    async with httpx.AsyncClient(
        base_url=path,
        **(await asyncio.to_thread(https_options, source)),
        timeout=4,
        trust_env=False,
        follow_redirects=False,
        headers={"Accept": "application/xml", "Accept-Encoding": "identity"},
    ) as client:
        probe, _ = await document(client, "probe")
        fields = mapping(probe, source)
        snapshot, observed = {}, {}
        root, meta = await document(client, "current")
        instance = meta["instanceId"]
        cursor = int(meta["nextSequence"])
        for frame in decode(root, fields, snapshot, baseline=True, max_age=source.max_age, observed=observed):
            yield frame
        while True:
            await asyncio.sleep(source.period)
            root, meta = await document(client, "sample", {"from": cursor, "count": 512})
            next_seq = int(meta["nextSequence"])
            if meta["instanceId"] != instance or cursor < int(meta["firstSequence"]) or next_seq < cursor:
                raise ConnectionError("agent buffer gap or restart")
            cursor = next_seq
            for frame in decode(root, fields, snapshot, max_age=source.max_age, observed=observed):
                yield frame
