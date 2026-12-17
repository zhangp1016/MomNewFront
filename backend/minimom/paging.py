import hashlib
import hmac
import json
import secrets

from .errors import Problem
from .identity.service import Actor
from .modules import Query


class Pager:
    """Scope cursor and snapshot signatures to the authorized data revision."""

    def __init__(self):
        self._key = secrets.token_bytes(32)

    def at(self, revision: int):
        page = Pager()
        page._key = hmac.digest(self._key, str(revision).encode(), "sha256")
        return page

    def _sign(self, value) -> str:
        encoded = json.dumps(value, sort_keys=True, separators=(",", ":")).encode()
        return hmac.new(self._key, encoded, hashlib.sha256).hexdigest()[:32]

    def snapshot(self, actor: Actor, query: Query) -> str:
        # The order list and its aggregate share base conditions, independently of drill-down and sort.
        params = {
            k: v
            for k, v in query.params.items()
            if k not in {"limit", "snapshotId", "cursor", "metric", "sort"}
        }
        op = "listOrders" if query.operation == "orderSummary" else query.operation
        stamp = self._sign([actor.public(), actor.area_id, sorted(actor.files), op, params])
        if query.params.get("snapshotId", stamp) != stamp:
            raise Problem(409, "snapshot_changed")
        return stamp

    def page(self, actor: Actor, query: Query, rows: list[dict], meta: dict) -> dict:
        stamp = self.snapshot(actor, query)
        limit = int(query.params.get("limit", 36))

        def cursor_for(offset: int) -> str:
            signature = self._sign([stamp, offset, query.params.get("metric"), query.params.get("sort")])
            return f"{offset}.{signature}"

        offset = 0
        if cursor := query.params.get("cursor"):
            number = str(cursor).partition(".")[0]
            if not number.isascii() or not number.isdecimal():
                raise Problem(409, "cursor_invalid")
            offset = int(number)
            if not (0 < offset < len(rows)) or cursor != cursor_for(offset):
                raise Problem(409, "cursor_invalid")
        end = offset + limit
        return {
            **meta,
            "items": rows[offset:end],
            "total": len(rows),
            "snapshotId": stamp,
            "nextCursor": cursor_for(end) if end < len(rows) else None,
        }
