"""Validate recorded observations offline or forward a read-only adapter's output to MiniMOM."""

import argparse
import json
import os
import re
import sys
from contextlib import nullcontext
from urllib.parse import urlsplit

import httpx
from pydantic import ValidationError

from .config import API, LOOPBACK
from .errors import Problem
from .factory.observations import GatewayBatch, Replay

LIMIT = 128 * 1024


def unique(fields):
    result = {}
    for key, value in fields:
        if key in result:
            raise ValueError("duplicate_field")
        result[key] = value
    return result


def recording(data: bytes) -> Replay:
    if len(data) > LIMIT:
        raise Problem(413, "body_limit")
    text = data.decode("utf-8-sig").strip()
    try:
        value = json.loads(text, object_pairs_hook=unique)
    except json.JSONDecodeError:
        value = [json.loads(line, object_pairs_hook=unique) for line in text.splitlines() if line.strip()]
    if isinstance(value, list):
        value = {"samples": value}
    if isinstance(value, dict) and "seq" in value:
        value = {"samples": [value]}
    return Replay.model_validate(value)


def settings(env):
    # Neither the recording nor the server's reply chooses the destination or identity.
    origin = env.get("MINIMOM_GATEWAY_ORIGIN", "")
    parsed = urlsplit(origin)
    if (
        not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or not re.fullmatch(r"[a-z0-9.-]+(:[1-9]\d{0,4})?", parsed.netloc)
        or parsed.port == 0
        or origin != f"{parsed.scheme}://{parsed.netloc}"
        or not (parsed.scheme == "https" or parsed.scheme == "http" and parsed.hostname in LOOPBACK)
    ):
        raise Problem(400, "invalid_gateway_origin")
    key = env.get("MINIMOM_GATEWAY_KEY", "")
    channel = env.get("MINIMOM_GATEWAY_CHANNEL", "")
    if not channel or not re.fullmatch(r"[a-f0-9]{64}", key):
        raise Problem(400, "missing_gateway_credentials")
    return origin, channel, key


def publish(client, destination, samples):
    origin, channel, key = destination
    batch = GatewayBatch.model_validate({"channelId": channel, "samples": samples})
    payload = batch.model_dump_json(exclude_none=True).encode()
    if len(payload) > LIMIT:
        raise Problem(413, "body_limit")
    headers = {
        "Origin": origin,
        "Authorization": "Bearer " + key,
        "Content-Type": "application/json",
        "Accept-Encoding": "identity",
    }
    client.cookies.clear()
    with client.stream("POST", origin + API + "/device-observations", headers=headers, content=payload) as r:
        if r.status_code != 200 or r.headers.get("content-encoding", "identity") != "identity":
            raise Problem(r.status_code, "observation_not_acknowledged")
        raw = bytearray()
        for chunk in r.iter_bytes():
            if len(raw) + len(chunk) > 4096:
                raise Problem(502, "invalid_receipt")
            raw.extend(chunk)
    receipt = json.loads(raw, object_pairs_hook=unique)
    keys = {"accepted", "duplicates", "late"}
    if (
        not isinstance(receipt, dict)
        or set(receipt) != keys | {"receivedAt"}
        or any(type(receipt[k]) is not int or receipt[k] < 0 for k in keys)
        or receipt["accepted"] + receipt["duplicates"] != len(samples)
        or receipt["late"] > receipt["accepted"]
    ):
        raise Problem(502, "invalid_receipt")
    return {k: receipt[k] for k in sorted(keys)}


def batches(stream, follow):
    if not follow:
        yield stream.read(LIMIT + 1)
        return
    while data := stream.readline(LIMIT + 1):
        if len(data) > LIMIT:
            raise Problem(413, "body_limit")
        if data.strip():
            yield data


def run(stream, *, send=False, follow=False, env=None, transport=None):
    destination = settings(env if env is not None else os.environ) if send else None
    connection = (
        httpx.Client(timeout=5, trust_env=False, follow_redirects=False, transport=transport)
        if send
        else nullcontext()
    )
    with connection as client:
        for data in batches(stream, follow):
            timeline = recording(data).timeline()
            rows = timeline["samples"]
            summary = {"validated": len(rows), "duplicatesInInput": timeline["duplicates"]}
            if send:
                summary.update(publish(client, destination, rows))
            yield summary


def main(argv=None):
    parser = argparse.ArgumentParser(description="MiniMOM 只读采集联调。默认离线校验，不访问网络。")
    parser.add_argument("file", nargs="?", default="-", help="UTF-8 JSON 或 NDJSON，默认从标准输入读取")
    parser.add_argument("--send", action="store_true", help="向显式配置的 MiniMOM 上报观测值")
    parser.add_argument("--stream", action="store_true", help="逐行处理 NDJSON，遇错停止，已确认行不会回滚")
    args = parser.parse_args(argv)
    try:
        source = nullcontext(sys.stdin.buffer) if args.file == "-" else open(args.file, "rb")
        with source as stream:
            for summary in run(stream, send=args.send, follow=args.stream):
                print(json.dumps(summary), flush=True)
    except Problem as error:
        print(f"校验或上报未完成 {error.status} {error.code}", file=sys.stderr)
    except ValidationError as error:
        item = error.errors(include_input=False, include_context=False)[0]
        index = next((v for v in item["loc"] if isinstance(v, int)), None)
        position = f"第 {index + 1} 条" if index is not None else "数据包"
        print(f"{position}不符合采集格式 {item['type']}", file=sys.stderr)
    except (ValueError, RecursionError):
        print("请检查 UTF-8 JSON、字段和网关配置。", file=sys.stderr)
    except (OSError, httpx.HTTPError):
        print("文件读取或上报中断。请核对原始序号与服务收据后再重试。", file=sys.stderr)
    else:
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
