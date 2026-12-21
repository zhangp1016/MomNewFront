"""Read-only OPC UA adapter. One coherent read per notification group / refresh interval."""

import asyncio
from datetime import UTC, datetime

from asyncua import Client, ua

from .transport import secure_ua


class Changes:
    def __init__(self):
        self.event = asyncio.Event()
        self.failed = False

    def datachange_notification(self, node, val, data):
        self.event.set()

    def status_change_notification(self, status):
        if status.Status.is_bad():
            self.failed = True
            self.event.set()


async def stream(source):
    client = Client(source.endpoint, timeout=4)
    if source.authRef:
        await secure_ua(client, source)
    async with client:
        ns = await client.get_namespace_index(source.namespace) if source.namespace else 0
        nodes = []
        for point in source.points.values():
            nodeid = point if point.startswith(("ns=", "i=", "s=")) else ua.NodeId(point, ns)
            nodes.append(client.get_node(nodeid))
        changes = Changes()
        subscription = await client.create_subscription(min(200, source.period * 500), changes)
        clock = source.points.get("tick")
        watched = [nodes[list(source.points).index("tick")]] if clock else nodes
        handles = await subscription.subscribe_data_change(watched)
        mandatory = 0 if clock else list(source.points).index("state")
        if not isinstance(handles[mandatory], int):
            raise ValueError("clock or state node unavailable")
        previous = None
        while True:
            changes.event.clear()
            if changes.failed:
                raise ConnectionError("subscription interrupted")
            values = {}
            now = datetime.now(UTC)
            results = await client.read_attributes(nodes)
            for key, result in zip(source.points, results, strict=True):
                stamp = result.SourceTimestamp
                if not result.StatusCode.is_good() or result.Value is None:
                    continue
                if source.max_age and (
                    not stamp or not -2 <= (now - stamp).total_seconds() <= source.max_age
                ):
                    continue
                values[key] = result.Value.Value
            if clock:
                tick = values.get("tick")
                if not tick:
                    # Startup or incomplete update. A keep-alive alone cannot refresh the machine.
                    pass
                elif tick != previous:
                    previous = tick
                    yield int(tick), values
            else:
                # A successful on-demand read is an observation, even of a stable value.
                if "state" not in values:
                    raise ValueError("bad state node")
                yield int(now.timestamp() * 1000), values
            try:
                await asyncio.wait_for(changes.event.wait(), timeout=source.period)
                if not clock:
                    # Coalesce notifications rather than oversampling a fast-changing source.
                    elapsed = (datetime.now(UTC) - now).total_seconds()
                    await asyncio.sleep(max(0, source.period - elapsed))
            except TimeoutError:
                pass
