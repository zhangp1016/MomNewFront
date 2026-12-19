"""Materialize the authorized business snapshot once, then run independent what-if calculations."""

from collections import defaultdict
from dataclasses import dataclass

from ..factory.fields import ensure
from .assumptions import REQUIRED
from .evidence import due_summary


@dataclass
class Floor:
    day: str
    zone: str
    orders: dict
    rows: dict
    tasks: dict
    lots: dict
    stations: dict
    stock: dict
    products: dict

    @classmethod
    def build(cls, ops, day, zone, stations, stock=None):
        orders = {o["id"]: o for o in ops["orders"] if o["state"] != "delivered"}
        lots = {b["id"]: b for o in orders.values() for line in o["items"] for b in line["batches"]}
        return cls(
            day,
            zone,
            orders,
            {r["id"]: r for r in due_summary(list(orders.values()), ops["transfers"], day)},
            {t["id"]: t for t in ops["tasks"] if t["orderId"] in orders and t["state"] != "completed"},
            lots,
            stations,
            stock or {},
            {line["productId"]: line["productName"] for o in ops["orders"] for line in o["items"]},
        )

    @classmethod
    def read(cls, book):
        stations = {
            s.id: dict(id=s.id, code=s.code, name=s.name, kind=s.kind, area=s.area_id, active=s.active)
            for s in book.stations.values()
        }
        stock = {}
        for spec in book.resources.values():
            assets = [
                dict(
                    id=a.id,
                    code=a.code,
                    area=a.area_id,
                    station=a.station_id,
                    state=book.asset_state(a),
                    quantity=a.balance,
                    valid=a.valid_until,
                )
                for a in book.by_spec[spec.id]
                if a.active
            ]
            stock[spec.id] = dict(
                active=spec.active, bulk=spec.kind == "material" or spec.consumable, assets=assets
            )
        floor = cls.build(book.live_orders(), book.actor.business_date, book.actor.timezone, stations, stock)
        if book.can("products.read"):
            floor.products.update(
                {p.id: f"{p.code} · {p.name}" for p in book.products.values() if p.id in floor.products}
            )
        return floor

    def current(self, profile):
        # Automatically omit superseded assignments. They remain in earlier frozen records.
        issues = {(i.get("batchId"), i["code"]) for row in self.rows.values() for i in row["issues"]}
        movable = {
            k
            for k, t in self.tasks.items()
            if t["state"] in {"waiting", "ready"} and not t["done"] and not t["technicalHold"]
        }
        return profile.model_copy(
            update={
                "estimates": [r for r in profile.estimates if r.taskId in self.tasks],
                "recoveries": [r for r in profile.recoveries if (r.batchId, r.code) in issues],
                "targets": [r for r in profile.targets if r.orderId in self.orders],
                "alternates": [r for r in profile.alternates if r.taskId in movable],
                "queue": [t for t in profile.queue if t in movable],
            }
        )

    def validate(self, profile):
        ensure(self.current(profile) == profile, "revision_conflict")
        refs = [r.stationId for r in [*profile.closures, *profile.rates, *profile.alternates]]
        ensure(all(k in self.stations for k in refs), "invalid_station", 422)
        for item in profile.alternates:
            ensure(self.tasks[item.taskId]["stationId"] != item.stationId, "invalid_station", 422)

    def options(self):
        orders = []
        for row in self.rows.values():
            lots = []
            order = self.orders[row["id"]]
            for line in order["items"]:
                for lot in line["batches"]:
                    if lot["eligible"] <= lot["shipped"]:
                        continue
                    lots.append(
                        {
                            "id": lot["id"],
                            "batchNo": lot["batchNo"],
                            "drawing": lot.get("drawing"),
                            "product": line["productName"],
                            "productId": line["productId"],
                            "available": lot["available"],
                            "remaining": lot["eligible"] - lot["shipped"],
                        }
                    )
            orders.append({**row, "batches": lots})
        return dict(
            orders=orders,
            products=sorted(self.products.items(), key=lambda p: p[1]),
            stations=list(self.stations.values()),
            tasks=[
                {
                    k: t[k]
                    for k in (
                        "id",
                        "stationId",
                        "stationCode",
                        "orderId",
                        "orderNo",
                        "batchNo",
                        "name",
                        "state",
                        "done",
                        "technicalHold",
                        "quantity",
                    )
                }
                for t in self.tasks.values()
            ],
            approvals=REQUIRED,
        )


def replacement_checks(floor, profile, focus, task_id):
    task = floor.tasks.get(task_id)
    ensure(task and task["orderId"] == focus, "not_found", 404)
    rule = next((r for r in profile.alternates if r.taskId == task_id), None)
    missing = []
    if task["state"] not in {"waiting", "ready"} or task["done"] or task["technicalHold"]:
        missing.append("只允许调整未开工且无技术暂停的工序")
    if not rule:
        missing.append("尚无核准的备选工位记录")
    else:
        source = floor.stations[task["stationId"]]
        dest = floor.stations.get(rule.stationId)
        if not dest or not dest["active"] or dest["kind"] != source["kind"] or dest["area"] != source["area"]:
            missing.append("需要同车间、同类型且启用的工位")
        if rule.expires < floor.day:
            missing.append("备选资格已过期")
        missing.extend(label + "未确认" for code, label in REQUIRED.items() if code not in rule.checked)
        if any(not u.get("endedAt") for u in task.get("uses", [])):
            missing.append("已领用资源须先在现场核实移交")
    return rule, missing


class Supply:
    """Allocate bulk stock once and return reusable unit IDs as exclusive resources."""

    def __init__(self, floor):
        self.floor = floor
        self.spent = defaultdict(int)

    def check(self, task, station):
        assets = []
        gaps = []
        valid = []
        deductions = {}
        for req in task.get("requirements", []):
            rid = req["resourceId"]
            spec = self.floor.stock.get(rid)
            if not spec or not spec["active"]:
                gaps.append(req["code"] + " 规格不可用")
                continue
            matching = [
                a
                for a in spec["assets"]
                if a["area"] in (None, station["area"]) and a["station"] in (None, station["id"])
            ]
            held = [
                u
                for u in task.get("uses", [])
                if u["resourceId"] == rid and (spec["bulk"] or not u["endedAt"])
            ]
            need = req["quantity"]
            for use in held:
                a = next((x for x in matching if x["code"] == use["assetCode"]), None)
                if not spec["bulk"]:
                    if not a or a["state"] == "unconfirmed":
                        gaps.append(req["code"] + " 已领实物待核实")
                        continue
                    assets.append("asset:" + a["id"])
                    if a["valid"]:
                        valid.append(a["valid"])
                need -= use["quantity"]
            for a in sorted(matching, key=lambda v: (not v["station"], not v["area"], v["code"])):
                if need <= 0:
                    break
                if a["state"] != "available":
                    continue
                n = min(need, a["quantity"] - self.spent[a["id"]] - deductions.get(a["id"], 0))
                if n <= 0:
                    continue
                need -= n
                if spec["bulk"]:
                    deductions[a["id"]] = deductions.get(a["id"], 0) + n
                else:
                    assets.append("asset:" + a["id"])
                    if a["valid"]:
                        valid.append(a["valid"])
            if need > 0:
                gaps.append(f"{req['code']} 缺 {need}，核实到料或领用")
        if not gaps:
            for item, n in deductions.items():
                self.spent[item] += n
        return tuple(assets), gaps, min(valid, default=None)
