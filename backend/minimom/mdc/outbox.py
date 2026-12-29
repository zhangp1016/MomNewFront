"""Durable per-channel sequence and append-before-send spool. One writer per registry."""

import json
from contextlib import contextmanager

from ..factory.observations import Observation, timestamp
from .runtime import connect

WINDOW = 86_400_000


class Outbox:
    def __init__(self, directory):
        self.db = connect(directory / "outbox.db")
        self.db.executescript("""
          PRAGMA journal_mode=WAL;
          PRAGMA synchronous=FULL;
          CREATE TABLE IF NOT EXISTS counters(
            channel TEXT PRIMARY KEY, seq INTEGER NOT NULL, at INTEGER NOT NULL,
            sent INTEGER NOT NULL DEFAULT 0, duplicates INTEGER NOT NULL DEFAULT 0,
            late INTEGER NOT NULL DEFAULT 0, pending INTEGER NOT NULL DEFAULT 0,
            quarantined INTEGER NOT NULL DEFAULT 0, last_ack INTEGER
          );
          CREATE TABLE IF NOT EXISTS spool(
            channel TEXT NOT NULL, seq INTEGER NOT NULL, at INTEGER NOT NULL, payload TEXT NOT NULL,
            PRIMARY KEY(channel,seq)
          );
          CREATE TABLE IF NOT EXISTS quarantine(
            channel TEXT NOT NULL, seq INTEGER NOT NULL, at INTEGER NOT NULL, payload TEXT NOT NULL,
            reason TEXT NOT NULL, PRIMARY KEY(channel,seq)
          );
        """)

    @contextmanager
    def transaction(self):
        self.db.execute("BEGIN IMMEDIATE")
        try:
            yield
            self.db.commit()
        except BaseException:
            self.db.rollback()
            raise

    def close(self):
        self.db.close()

    def stats(self, channel):
        row = self.db.execute("SELECT * FROM counters WHERE channel=?", (channel,)).fetchone()
        return dict(row) if row else {}

    def append(self, channel, at, row, *copies):
        """Persist one canonical observation for each independently acknowledged queue."""
        queues = (channel, *copies)
        with self.transaction():
            previous = [self.stats(key) for key in queues]
            if any(at <= prev.get("at", 0) for prev in previous):
                return False
            seq = max(at, max(prev.get("seq", 0) for prev in previous) + 1)
            sample = Observation.model_validate({"seq": seq, "capturedAt": timestamp(at), **row})
            payload = sample.model_dump_json(exclude_none=True)
            self.db.executemany(
                """INSERT INTO counters(channel,seq,at,pending) VALUES(?,?,?,1)
                ON CONFLICT(channel) DO UPDATE SET seq=excluded.seq, at=excluded.at, pending=pending+1""",
                [(key, seq, at) for key in queues],
            )
            self.db.executemany(
                "INSERT INTO spool VALUES(?,?,?,?)",
                [(key, seq, at, payload) for key in queues],
            )
        return True

    def batch(self, channel, limit=100):
        rows = []
        size = 0
        for entry in self.db.execute(
            "SELECT payload FROM spool WHERE channel=? ORDER BY seq LIMIT ?", (channel, limit)
        ):
            payload = entry["payload"]
            if size + len(payload.encode()) > 125 * 1024:
                break
            rows.append(json.loads(payload))
            size += len(payload.encode()) + 1
        return rows

    def confirm(self, channel, rows, receipt, at):
        count = len(rows)
        if receipt["accepted"] + receipt["duplicates"] != count:
            raise ValueError("invalid receipt")
        with self.transaction():
            removed = self.db.executemany(
                "DELETE FROM spool WHERE channel=? AND seq=?", [(channel, s["seq"]) for s in rows]
            )
            if removed.rowcount != count:
                raise ValueError("outbox mismatch")
            self.db.execute(
                """UPDATE counters SET sent=sent+?,duplicates=duplicates+?,late=late+?,
                            pending=pending-?,last_ack=? WHERE channel=?""",
                (receipt["accepted"], receipt["duplicates"], receipt["late"], count, at, channel),
            )

    def quarantine(self, channel, seq, reason):
        with self.transaction():
            self.db.execute(
                """INSERT INTO quarantine SELECT *,? FROM spool
                WHERE channel=? AND seq<=?""",
                (reason, channel, seq),
            )
            n = self.db.execute("DELETE FROM spool WHERE channel=? AND seq<=?", (channel, seq)).rowcount
            self.db.execute(
                """UPDATE counters SET pending=pending-?, quarantined=quarantined+?
                WHERE channel=?""",
                (n, n, channel),
            )
        return n

    def expire(self, channel, now):
        row = self.db.execute(
            "SELECT seq,at FROM spool WHERE channel=? ORDER BY seq LIMIT 1", (channel,)
        ).fetchone()
        if not row or row["at"] >= now - WINDOW:
            return 0
        newest = self.db.execute(
            "SELECT max(seq) FROM spool WHERE channel=? AND at<?", (channel, now - WINDOW)
        ).fetchone()[0]
        return self.quarantine(channel, newest, "expired")
