"""Policy, one-shot decisions and evidence for the loopback lab only.

The IPC database is shared by the local API, signal generator and observer. No
addresses, credentials or controller instructions are accepted here.
"""

import json

from .runtime import millis

PERMIT_MS = 60 * 60 * 1000
CONFIRM_MS = 45_000
# min, max, balanced threshold, persistence
RULES = {
    "breakage": (40, 90, 65, 3),
    "chipping": (15, 50, 30, 3),
    "overload": (55, 95, 65, 3),
    "wear": (10, 40, 20, 3),
}


def defaults():
    return {
        "revision": 0,
        "permits": {},
        "templates": {
            key: dict(enabled=key != "wear", threshold=v[2], count=v[3], mode="alert", action=None)
            for key, v in RULES.items()
        },
    }


def permitted(policy, action, mode, at):
    permit = policy["permits"].get(action)
    return bool(
        permit
        and permit["until"] > at >= permit["since"]
        and (permit["level"] == mode or (mode == "manual" and permit["level"] == "auto"))
    )


def connected(runtime, site, at):
    health = runtime.summary(site.channel)
    return bool(
        health.get("connected")
        and health.get("mapping") == site.mapping
        and not any(health.get(k) for k in ("disabled", "inputError", "outputError"))
        and -2000 <= at - health.get("lastSource", 0) < 6000
        and health.get("sourceState") not in ("offline", "unknown")
    )


class Lab:
    def __init__(self, runtime, site):
        if not site.simulated:
            raise ValueError("simulation_only")
        self.rt = runtime
        self.db = runtime.db
        self.site = site
        self.channel = site.channel
        self.binding = site.mapping

    def policy(self, at):
        row = self.db.execute("SELECT data FROM lab_policy WHERE binding=?", (self.binding,)).fetchone()
        config = json.loads(row[0]) if row else defaults()
        for key, permit in list(config["permits"].items()):
            if not permit["since"] <= at < permit["until"]:
                self.demote(config, key)
        return config

    @staticmethod
    def demote(policy, action):
        policy["permits"].pop(action, None)
        for rule in policy["templates"].values():
            if rule["action"] == action:
                rule.update(mode="alert", action=None)

    def save_policy(self, config):
        config["revision"] += 1
        self.db.execute("INSERT OR REPLACE INTO lab_policy VALUES(?,?)", (self.binding, json.dumps(config)))

    def trial(self, token):
        row = self.db.execute(
            "SELECT data FROM lab_trials WHERE id=? AND binding=?", (token, self.binding)
        ).fetchone()
        return json.loads(row[0]) if row else None

    def record(self, token, data):
        self.db.execute(
            """INSERT INTO lab_trials VALUES(?,?,?)
            ON CONFLICT(id) DO UPDATE SET data=excluded.data WHERE binding=excluded.binding""",
            (token, self.binding, json.dumps(data)),
        )

    def finish(self, token, trial, at, reason):
        trial["end"] = reason
        self.record(token, trial)
        self.rt.mark(token, decision=reason, finished=at)

    def disarm(self, run, trial, at, reason):
        if run["acknowledged"] and run["decision"] == "accepted":
            # A receipt cannot be cancelled retroactively. Only observe feedback.
            trial.setdefault("disarmed", reason)
            self.record(run["id"], trial)
        else:
            self.finish(run["id"], trial, at, reason)

    def active(self):
        rows = self.rt.last(self.channel)
        if rows and not rows[0]["finished"]:
            run = rows[0]
            return run, self.trial(run["id"])
        return None, None

    def restart(self):
        # Permit lifetime never spans a simulator process. Thresholds and history do.
        with self.rt.atomic():
            now = millis()
            policy = self.policy(now)
            for action in list(policy["permits"]):
                self.demote(policy, action)
            self.save_policy(policy)
            run, trial = self.active()
            if run:
                if trial:
                    self.finish(run["id"], trial, now, "restart")
                else:
                    self.rt.mark(run["id"], decision="restart", finished=now)

    def snapshot(self, history=False):
        now = millis()
        rows = self.db.execute(
            """SELECT e.id,e.scenario,e.created,e.started,e.detected,e.acknowledged,e.decision,
               e.moving,e.stopped,e.finished,t.data FROM experiments e JOIN lab_trials t ON e.id=t.id
               WHERE e.channel=? AND t.binding=? ORDER BY e.created DESC,e.rowid DESC LIMIT 12""",
            (self.channel, self.binding),
        ).fetchall()
        data = self.policy(now)
        data.update(ready=connected(self.rt, self.site, now), runs=[])
        for row in rows:
            info = dict(row)
            trial = json.loads(info.pop("data"))
            info.update(trial)
            data["runs"].append(info)
        if history:
            log = self.db.execute(
                """SELECT at,actor,change FROM lab_log WHERE binding=?
                ORDER BY at DESC,rowid DESC LIMIT 12""",
                (self.binding,),
            )
            data["history"] = [dict(at=r[0], who=r[1], **json.loads(r[2])["command"]) for r in log]
        return data

    def _start(self, config, kind, actor, nonce, response="normal", adaptive=None):
        """Freeze the selected rule. Unregistered/old exercises have no action authority."""
        token = self.rt.schedule(self.channel, kind, actor, "guard/" + nonce)
        if adaptive:
            trial = dict(adaptive=adaptive, action="adaptive", mode="manual", points=[])
        else:
            rule = config["templates"][kind]
            trial = dict(kind=kind, rule=rule, mode=rule["mode"], action=rule["action"], response=response)
        self.record(token, trial)
        return token

    def apply(self, actor, name, nonce, revision, command):
        with self.rt.atomic():
            change = json.dumps(dict(actor=actor, revision=revision, command=command), sort_keys=True)
            previous = self.db.execute(
                "SELECT change,result FROM lab_log WHERE binding=? AND nonce=?", (self.binding, nonce)
            ).fetchone()
            if previous:
                if previous[0] != change:
                    raise ValueError("idempotency_conflict")
                return json.loads(previous[1])
            now = millis()
            config = self.policy(now)
            if config["revision"] != revision:
                raise ValueError("guard_changed")
            result = self._apply(config, actor, nonce, now, command)
            reply = dict(revision=config["revision"], id=result)
            self.db.execute(
                "INSERT INTO lab_log VALUES(?,?,?,?,?,?)",
                (self.binding, nonce, name, now, change, json.dumps(reply)),
            )
            return reply

    def _apply(self, config, actor, nonce, now, command):
        op = command["type"]
        action = command.get("action")
        run, trial = self.active()
        if op == "permit":
            level = command["level"]
            self.demote(config, action)
            if trial and trial["action"] == action:
                self.disarm(run, trial, now, "revoked")
            if level != "off":
                config["permits"][action] = dict(level=level, since=now, until=now + PERMIT_MS)
            self.save_policy(config)
        elif op == "template":
            key = command["key"]
            rule = command["rule"]
            lower, upper, *_ = RULES[key]
            if not lower <= rule["threshold"] <= upper:
                raise ValueError("guard_threshold")
            if rule["mode"] != "alert":
                if not rule["enabled"] or not permitted(config, rule["action"], rule["mode"], now):
                    raise ValueError("guard_unlicensed")
            if trial and trial.get("kind") == key:
                self.disarm(run, trial, now, "changed")
            config["templates"][key] = rule
            self.save_policy(config)
        elif op in ("decide", "exit"):
            if not run or not trial or command["id"] != run["id"]:
                raise ValueError("guard_ended")
            token = run["id"]
            if op == "exit":
                self.finish(token, trial, now, "cancelled")
            else:
                if (
                    trial["mode"] != "manual"
                    or not run["detected"]
                    or trial.get("requested")
                    or not run["detected"] <= now < trial["deadline"]
                ):
                    raise ValueError("guard_ended")
                if not command["accept"]:
                    self.finish(token, trial, now, "declined")
                else:
                    if not permitted(config, trial["action"], "manual", now):
                        raise ValueError("guard_unlicensed")
                    if not connected(self.rt, self.site, now):
                        raise ValueError("simulator_offline")
                    trial.update(requested=now, confirmed=True)
                    self.record(token, trial)
            return token
        elif op in ("exercise", "adaptive"):
            if not connected(self.rt, self.site, now):
                raise ValueError("simulator_offline")
            if op == "adaptive":
                if not permitted(config, "adaptive", "manual", now):
                    raise ValueError("guard_unlicensed")
                return self._start(config, "adaptive", actor, nonce, adaptive=command["settings"])
            key = command["key"]
            if not config["templates"][key]["enabled"]:
                raise ValueError("guard_disabled")
            return self._start(config, key, actor, nonce, command["response"])
        else:
            raise ValueError("unsupported_guard_change")
        return None
