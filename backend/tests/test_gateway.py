import io
import json

import httpx
import pytest
from pydantic import ValidationError

from minimom.errors import Problem
from minimom.gateway import LIMIT, main, run

ROW = dict(seq=1, capturedAt="2026-03-04T17:04:03.500+08:00", state="idle", rpm=0)
DATA = json.dumps(ROW).encode()
TEST = {
    "MINIMOM_GATEWAY_ORIGIN": "http://localhost:8100",
    "MINIMOM_GATEWAY_KEY": "c" * 64,
    "MINIMOM_GATEWAY_CHANNEL": "C-1",
}


def test_dry_run_cannot_send_even_with_credentials(tmp_path, capsys):
    path = tmp_path / "test.ndjson"
    path.write_bytes(b"\xef\xbb\xbf" + DATA + b"\n" + DATA)
    assert main([str(path)]) == 0
    assert json.loads(capsys.readouterr().out) == {"validated": 1, "duplicatesInInput": 1}
    count = list(run(io.BytesIO(path.read_bytes()), env=TEST, follow=True))
    assert len(count) == 2 and all("accepted" not in row for row in count)
    path.write_bytes(b'{"token":"test-secret","sample":"private"}')
    assert main([str(path)]) == 1
    error = capsys.readouterr().err
    assert "test-secret" not in error and "private" not in error
    for payload in (b'{"seq":1,"seq":2}', b" " * (LIMIT + 1), json.dumps([ROW] * 601).encode()):
        with pytest.raises((ValueError, Problem, ValidationError)):
            list(run(io.BytesIO(payload)))
    with pytest.raises(Problem, match="sample_conflict"):
        list(run(io.BytesIO(json.dumps([ROW, dict(ROW, rpm=2)]).encode())))


@pytest.mark.parametrize("origin", ["", "http://192.168.1.1", "https://server/x", "https://a@b", "http://x?"])
def test_bad_destinations_do_not_receive_keys(origin):
    with pytest.raises(Problem, match="gateway_origin"):
        list(run(io.BytesIO(DATA), send=True, env={**TEST, "MINIMOM_GATEWAY_ORIGIN": origin}))


def test_send_restricts_payload_and_only_accepts_a_receipt():
    calls = []

    def serve(request):
        calls.append(request)
        assert request.url == "http://localhost:8100/api/v1/device-observations"
        assert request.headers["authorization"] == "Bearer " + TEST["MINIMOM_GATEWAY_KEY"]
        assert request.headers["origin"] == TEST["MINIMOM_GATEWAY_ORIGIN"]
        assert "cookie" not in request.headers
        assert json.loads(request.content) == {
            "channelId": "C-1",
            "samples": [dict(ROW, capturedAt="2026-03-04T09:04:03.500+00:00")],
        }
        receipt = dict(accepted=1, duplicates=0, late=0, receivedAt="2026-03-04T09:04:05+00:00")
        if len(calls) == 3:
            return httpx.Response(302, headers={"Location": "https://invalid.invalid/"})
        if len(calls) == 4:
            receipt["command"] = "bogus"
        return httpx.Response(200, headers={"Set-Cookie": "token=wrong; Path=/"}, json=receipt)

    def send(raw, follow=True):
        return list(
            run(io.BytesIO(raw), send=True, follow=follow, env=TEST, transport=httpx.MockTransport(serve))
        )

    assert len(send(DATA + b"\n" + DATA)) == 2
    with pytest.raises(Problem, match="not_acknowledged"):
        send(DATA)
    with pytest.raises(Problem, match="invalid_receipt"):
        send(DATA)
    with pytest.raises(ValidationError):
        send(json.dumps([dict(ROW, seq=i) for i in range(121)]).encode(), False)
    with pytest.raises(ValidationError):
        send(json.dumps(dict(ROW, command="test")).encode())
    assert len(calls) == 4
