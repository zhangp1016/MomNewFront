from ..identity.service import Actor
from ..modules import Query
from .paging import Pager

RISK_CODES = {"due": {"overdue", "late", "dueSoon"}, "exception": {"blocked", "hold", "review", "trace"}}
METRICS = ("open", "prepare", "due", "exception", "complete")


def visible(actor: Actor, row: dict) -> bool:
    stations = row["stations"]
    return actor.stations is None or (
        bool(stations) and all(actor.can_view_station(s["id"]) for s in stations)
    )


def matches(row: dict, metric: str) -> bool:
    if metric == "open":
        return row["stage"] != "delivered"
    if metric in RISK_CODES:
        return any(risk["code"] in RISK_CODES[metric] for risk in row["risks"])
    return row["stage"] == metric


def order_rows(actor: Actor, query: Query, items: list[dict], meta: dict, pager: Pager) -> dict:
    visible_rows = [r for r in items if visible(actor, r)]
    args = query.params
    stage, state, customer = args.get("stage"), args.get("state"), args.get("customerId")
    rows = [
        r
        for r in visible_rows
        if (not stage or stage == r["stage"])
        and (not customer or customer == r["customer"]["id"])
        and (not state or state == r["state"] or (state == "exception" and matches(r, "exception")))
    ]
    if query.operation == "orderSummary":
        customers = {r["customer"]["id"]: r["customer"] for r in visible_rows}
        return {
            **meta,
            "total": len(visible_rows),
            "scopeCount": len(rows),
            "customers": sorted(customers.values(), key=lambda c: c["id"]),
            "counts": {key: sum(matches(r, key) for r in rows) for key in METRICS},
            "snapshotId": pager.snapshot(actor, query),
        }
    if metric := args.get("metric"):
        rows = [r for r in rows if matches(r, str(metric))]
    if args.get("sort") == "id":
        rows.sort(key=lambda r: (r["orderNo"], r["id"]), reverse=True)
    else:
        rows.sort(key=lambda r: (r.get("due") or "9999-12-31", r["id"]))
    return pager.page(actor, query, rows, meta)
