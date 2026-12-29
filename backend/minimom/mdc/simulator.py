"""Independent loopback-only OPC UA servers and SHDR source for the official MTConnect Agent."""

import asyncio
import logging
from datetime import UTC, datetime

from asyncua import Server, ua

from .guard_store import Lab
from .profiles import AUX, FIELDS, MEASUREMENTS
from .runtime import Runtime, millis
from .showcase import Demonstrator
from .signals import signal

LOG = logging.getLogger(__name__)


async def next_second():
    await asyncio.sleep((1000 - millis() % 1000) / 1000)
    return millis() // 1000 * 1000


async def opcua(source, runtime, demonstrator=None):
    if not source.simulated:
        raise ValueError("only virtual signals allowed")
    server = Server()
    await server.init()
    server.set_endpoint(source.endpoint)
    server.set_server_name(f"MiniMOM Lab / {source.name}")
    server.iserver.allow_remote_admin = False
    server.set_security_policy([ua.SecurityPolicyType.NoSecurity])
    server.set_identity_tokens([ua.AnonymousIdentityToken])
    ns = await server.register_namespace(source.namespace)
    machine = await server.nodes.objects.add_object(ua.NodeId("Machine", ns), source.name)
    variables = {}
    for key, point in source.points.items():
        initial = 0.0 if key in MEASUREMENTS else 0 if key in ("counter", "tick") else ""
        variables[key] = await machine.add_variable(ua.NodeId(point, ns), key, initial)
    async with server:
        while True:
            at = await next_second()
            frame = signal(source, runtime, at, demonstrator)
            if frame is None:
                continue
            stamp = datetime.fromtimestamp(at / 1000, UTC)
            # Publish the tick last. A reader can reject a partially published frame.
            await variables["tick"].write_value(0)
            for key, node in variables.items():
                if key == "tick":
                    continue
                val = frame.get(key)
                if key in MEASUREMENTS and val is not None:
                    val = float(val)
                if val is None:
                    data = ua.DataValue(
                        StatusCode=ua.StatusCode(ua.StatusCodes.BadNoData), SourceTimestamp=stamp
                    )
                else:
                    data = ua.DataValue(Value=ua.Variant(val), SourceTimestamp=stamp)
                await node.write_value(data)
            await variables["tick"].write_value(at)


def shdr(row, at):
    items = dict(row)
    if "powerKw" in items:
        items["powerKw"] = round(items["powerKw"] * 1000)
    if "feedMmMin" in items:
        items["feedMmMin"] = items["feedMmMin"] / 60
    items["mode"] = {"auto": "AUTOMATIC"}.get(items.get("mode"), "UNAVAILABLE")
    items["state"] = {"running": "ACTIVE", "idle": "READY", "alarm": "INTERRUPTED"}.get(
        row["state"], "UNAVAILABLE"
    )
    items["availability"] = "UNAVAILABLE" if row["state"] == "offline" else "AVAILABLE"
    if items.get("alarm"):
        items["alarm"] = "LAB " + items["alarm"]
    items["tick"] = at
    stamp = datetime.fromtimestamp(at / 1000, UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    keys = ("availability", *FIELDS, *[f for f in AUX if f != "tick"], "tick")
    return (stamp + "".join(f"|{k}|{items.get(k, 'UNAVAILABLE')}" for k in keys) + "\n").encode()


async def adapter(source, runtime, port=7872, demonstrator=None):
    if not source.simulated:
        raise ValueError("only virtual signals allowed")
    writers = set()
    latest = None

    async def client(reader, writer):
        writers.add(writer)
        try:
            if latest:
                writer.write(latest)
            while line := await reader.readline():
                if line.startswith(b"* PING"):
                    writer.write(b"* PONG 10000\n")
                    await writer.drain()
        except (ConnectionError, ValueError):
            pass
        finally:
            writers.discard(writer)
            writer.close()

    server = await asyncio.start_server(client, "127.0.0.1", port)
    try:
        while server.is_serving():
            at = await next_second()
            frame = signal(source, runtime, at, demonstrator)
            if frame is None:
                continue
            latest = shdr(frame, at)
            for writer in tuple(writers):
                if writer.transport.get_write_buffer_size() > 65536:
                    writer.close()
                    continue
                writer.write(latest)
    finally:
        server.close()
        for writer in tuple(writers):
            writer.close()
        await server.wait_closed()


async def run(sources, directory, shdr_port=7872):
    demonstrator = Demonstrator.load(directory)
    runtime = Runtime(directory)
    try:
        async with asyncio.TaskGroup() as group:
            for site in sources.values():
                if site.simulated:
                    Lab(runtime, site).restart()
                    if site.protocol == "opcua":
                        group.create_task(opcua(site, runtime, demonstrator))
                    else:
                        group.create_task(adapter(site, runtime, shdr_port, demonstrator))
    finally:
        runtime.close()
