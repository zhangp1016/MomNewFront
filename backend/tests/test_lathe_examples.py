"""Keep the offline exercise aligned with the production observation format."""

from pathlib import Path
from types import SimpleNamespace

from examples import lathe_lab, lathe_stream
from minimom.factory.observations import Replay, time_ms
from minimom.gateway import recording


def test_stream_keeps_replay_timing_and_independent_feedback(monkeypatch):
    raw = Path(lathe_stream.__file__).with_name("device-lathe-cycle.json").read_bytes()
    fixture = recording(raw)
    elapsed = 0.0

    def advance(wait):
        nonlocal elapsed
        elapsed += wait

    monkeypatch.setattr(lathe_stream, "time", SimpleNamespace(monotonic=lambda: elapsed, sleep=advance))
    rows = []
    for sample in lathe_stream.records():
        rows.append(sample)
        assert sample["seq"] - rows[0]["seq"] == elapsed
    assert len(rows) == 74 and elapsed == 80
    streamed = Replay(samples=rows).timeline()["samples"]
    original = fixture.timeline()["samples"]
    start = time_ms(streamed[0]["capturedAt"])
    assert fixture.staleSeconds == 5
    for expected, actual in zip(original, streamed, strict=True):
        assert time_ms(actual["capturedAt"]) - start == expected["seq"] * 1000
        assert actual["seq"] - rows[0]["seq"] == expected["seq"]
        for field in ("seq", "capturedAt"):
            expected.pop(field)
            actual.pop(field)
        for field in ("incident", "feedback"):
            if field in expected:
                assert actual[field].pop("ref") == f"{rows[0]['seq']}-{expected[field].pop('ref')}"
        assert actual == expected
    assert "loadPct" not in rows[28] and rows[23]["rpm"] == 0
    assert rows[53]["incident"]["ref"] == rows[55]["feedback"]["ref"] == rows[57]["feedback"]["ref"]


def test_lab_uses_private_storage_and_loopback_even_with_service_environment(monkeypatch, tmp_path):
    (tmp_path / "dist-api").mkdir()
    (tmp_path / "dist-api/index.html").touch()
    monkeypatch.setattr(lathe_lab, "ROOT", tmp_path)
    monkeypatch.setenv("MINIMOM_DATABASE_URL", "invalid")
    monkeypatch.setenv("MINIMOM_PUBLIC_ORIGIN", "invalid")
    monkeypatch.setenv("MINIMOM_AI_MODE", "deepseek")
    monkeypatch.setenv("MINIMOM_AI_ALLOW_EXTERNAL", "true")
    captured = []

    def inspect(site, listener):
        host, port = listener.getsockname()
        assert host == "127.0.0.1" and site.public_origin == f"http://127.0.0.1:{port}"
        assert site.ai_mode == "off" and not site.ai_allow_external
        database = Path(site.database_url.get_secret_value().removeprefix("sqlite+aiosqlite:///"))
        assert database.parent.name.startswith("minimom-lab-")
        assert database.parent.exists() and not database.exists()
        captured.append(database)

    monkeypatch.setattr(lathe_lab, "exercise", inspect)
    lathe_lab.main()
    assert not captured[0].parent.exists()
