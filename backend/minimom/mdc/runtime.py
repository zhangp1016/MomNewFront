"""Local IPC for diagnostics and synthetic experiments. Contains no channel credentials."""

import json
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Literal
from uuid import uuid4

Scenario = Literal[
    "production",
    "reference",
    "chipping",
    "breakage",
    "overload",
    "wear",
    "reject",
    "timeout",
    "missing",
    "offline",
]
FAULTS = ("chipping", "breakage", "overload", "wear", "reject", "timeout")


def millis():
    return time.time_ns() // 1_000_000


def connect(path):
    db = sqlite3.connect(path, timeout=2, isolation_level=None)
    db.row_factory = sqlite3.Row
    return db


def prepare(path: Path):
    db = connect(path / "runtime.db")
    try:
        db.executescript("""
          PRAGMA journal_mode=WAL;
          CREATE TABLE IF NOT EXISTS health(
            channel TEXT PRIMARY KEY, source_time INTEGER, data TEXT
          );
          CREATE TABLE IF NOT EXISTS lab_origin(
            singleton INTEGER PRIMARY KEY CHECK(singleton=1), seconds INTEGER NOT NULL
          );
          CREATE TABLE IF NOT EXISTS experiments(
            id TEXT PRIMARY KEY, channel TEXT NOT NULL, nonce TEXT NOT NULL,
            scenario TEXT NOT NULL, actor TEXT NOT NULL, created INTEGER NOT NULL, started INTEGER,
            detected INTEGER, acknowledged INTEGER, moving INTEGER, stopped INTEGER,
            decision TEXT, finished INTEGER, UNIQUE(channel,nonce)
          );
          CREATE INDEX IF NOT EXISTS recent_experiments ON experiments(channel,created);
          CREATE TABLE IF NOT EXISTS lab_policy(
            binding TEXT PRIMARY KEY, data TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS lab_trials(
            id TEXT PRIMARY KEY, binding TEXT NOT NULL, data TEXT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS lab_log(
            binding TEXT NOT NULL, nonce TEXT NOT NULL, actor TEXT NOT NULL,
            at INTEGER NOT NULL, change TEXT NOT NULL, result TEXT NOT NULL,
            PRIMARY KEY(binding,nonce)
          );
          CREATE INDEX IF NOT EXISTS recent_lab_changes ON lab_log(binding,at);
        """)
        # Each installation gets a stable epoch. Older installed labs used the first UTC day.
        db.execute(
            """INSERT OR IGNORE INTO lab_origin
               SELECT 1,coalesce(min(source_time)/86400000*86400,?) FROM health""",
            (millis() // 1000,),
        )
    finally:
        db.close()


class Runtime:
    """Only the lab signal generator consumes requests. No commands in either protocol adapter."""

    def __init__(self, directory: Path):
        self.db = connect(directory / "runtime.db")

    def close(self):
        self.db.close()

    @contextmanager
    def atomic(self):
        if self.db.in_transaction:
            yield
            return
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            yield

    @property
    def epoch(self):
        return self.db.execute("SELECT seconds FROM lab_origin WHERE singleton=1").fetchone()[0]

    def health(self, name, snapshot):
        self.db.execute(
            """INSERT INTO health VALUES(?,?,?)
           ON CONFLICT(channel) DO UPDATE SET source_time=excluded.source_time,data=excluded.data""",
            (name, millis(), json.dumps(snapshot, ensure_ascii=False)),
        )

    def summary(self, channel):
        row = self.db.execute("SELECT * FROM health WHERE channel=?", (channel,)).fetchone()
        if not row:
            return {"connected": False}
        info = json.loads(row["data"])
        online = -2000 <= millis() - row["source_time"] < 6000
        return {**info, "heartbeat": row["source_time"], "connected": online}

    def last(self, channel, count=1):
        rows = self.db.execute(
            """SELECT * FROM experiments WHERE channel=?
             ORDER BY created DESC,rowid DESC LIMIT ?""",
            (channel, count),
        ).fetchall()
        return [{k: r[k] for k in r.keys() if k not in ("nonce", "channel", "actor")} for r in rows]

    def schedule(self, channel, scenario, actor, nonce):
        with self.atomic():
            previous = self.db.execute(
                "SELECT * FROM experiments WHERE channel=? AND nonce=?", (channel, nonce)
            ).fetchone()
            if previous:
                if previous["scenario"] != scenario or previous["actor"] != actor:
                    raise ValueError("idempotency_conflict")
                return previous["id"]
            now = millis()
            active = self.last(channel)
            if active and not active[0]["finished"]:
                old = active[0]
                if now - old["created"] < 100000 and scenario != "production":
                    raise ValueError("simulation_busy")
                self.mark(old["id"], finished=now, decision=old["decision"] or "cancelled")
            token = uuid4().hex
            self.db.execute(
                """INSERT INTO experiments(id,channel,scenario,actor,nonce,created)
                VALUES(?,?,?,?,?,?)""",
                (token, channel, scenario, actor, nonce, now),
            )
            return token

    def mark(self, token, **times):
        allowed = {"detected", "acknowledged", "started", "moving", "stopped", "finished", "decision"}
        if not times.keys() <= allowed:
            raise ValueError("unsupported lab field")
        fields = ",".join(f"{field}=coalesce({field},?)" for field in times)
        self.db.execute(
            f"UPDATE experiments SET {fields} WHERE id=? AND finished IS NULL", (*times.values(), token)
        )

    def current(self, channel, at):
        last = self.last(channel)
        if not last or last[0]["finished"]:
            return None
        rec = last[0]
        if at - rec["created"] > 100000:
            self.mark(rec["id"], finished=at, decision="expired")
            return None
        if rec["started"] is None:
            self.mark(rec["id"], started=at)
            rec["started"] = at
        return rec
