"""Project list, detail, quality and task views from the same set of immutable IDs."""

from collections import defaultdict
from datetime import date, datetime
from zoneinfo import ZoneInfo

from sqlalchemy import select

from ..order_queries import visible
from .context import iso
from .documents import common_ids, may_read_task_files, task_files
from .tables import Area, Batch, Customer, Delivery, Handoff, Line, Order, Task, Trace


def grouped(items, field):
    groups = defaultdict(list)
    for item in items:
        groups[getattr(item, field)].append(item)
    return groups


def totals(rows, quantity):
    fields = ("good", "hold", "frozen", "released", "shipped", "available")
    return {"quantity": quantity, **{f: sum(item[f] for item in rows) for f in fields}}


class Fulfillment:
    async def load_orders(self, *, history: bool):
        self.customers = {c.id: c.name for c in await self.rows(Customer)}
        self.lines = grouped(sorted(await self.rows(Line), key=lambda line: line.position), "order_id")
        self.batches = grouped(
            sorted((b for b in await self.rows(Batch) if not b.withdrawn), key=lambda b: b.number), "line_id"
        )
        self.cancelled = []
        self.history = history
        self.tasks = grouped(sorted(await self.rows(Task), key=lambda t: t.sequence), "batch_id")
        self.orders = {}
        self.plans = {}
        self.lot_rows = {}
        self.work = {}
        self.details = {}
        self.quality_lots = []
        self.transfers = []
        self.deliveries = (
            grouped(sorted(await self.rows(Delivery), key=lambda x: x.recorded_at, reverse=True), "line_id")
            if history and self.can("orders.detail")
            else {}
        )
        self.traces = defaultdict(list)
        self.my_reports = set()
        self.package_batches = defaultdict(list)
        for order in sorted(await self.rows(Order), key=lambda o: (o.delivered is not None, o.due, o.number)):
            if order.cancel_reason:
                if history and self.can("orders.detail") and self.actor.stations is None:
                    self.cancelled.append(
                        {
                            "id": order.id,
                            "orderNo": order.number,
                            "customer": self.customers[order.customer_id],
                            "items": [
                                {"product": line.product_name, "quantity": line.quantity}
                                for line in self.lines[order.id]
                            ],
                            "reason": order.cancel_reason,
                            "adjustments": order.adjustments or [],
                            "registeredOn": order.registered,
                            "due": order.due,
                        }
                    )
                continue
            self.order_data(order)
        if history and self.can("tasks.read"):
            await self.load_transfers()
        if history and (self.can("orders.detail") or self.can("tasks.read")):
            for event in sorted(await self.rows(Trace), key=lambda e: e.revision, reverse=True):
                # Personal review eligibility must stay out of the shared production index.
                if (
                    not self.indexed
                    and event.action == "report"
                    and event.operator_id == self.actor.person_id
                ):
                    self.my_reports.add(event.batch_id)
                if self.can("orders.detail") or event.task_id in self.work:
                    self.traces[event.batch_id].append(
                        {
                            "id": event.id,
                            "revision": event.revision,
                            "detail": None if self.indexed else event.detail,
                            "taskId": event.task_id,
                            "kind": event.action,
                            "quantity": event.quantity,
                            "actor": event.operator_name,
                            "at": iso(event.recorded_at),
                            "note": event.note,
                            "measurements": [] if self.indexed else event.measurements or [],
                        }
                    )

    async def load_transfers(self):
        names = dict(
            (await self.db.execute(select(Area.id, Area.name).where(Area.factory_id == self.shop))).all()
        )
        for x in sorted(await self.rows(Handoff), key=lambda r: r.events[-1]["revision"], reverse=True):
            outgoing = self.work.get(x.source_id)
            incoming = self.work.get(x.target_id)
            if not outgoing and not incoming:
                continue
            visible = outgoing or incoming
            _, batch, line = self.details[visible["id"]]
            self.transfers.append(
                {
                    "id": x.id,
                    "batchId": batch.id,
                    "batchNo": batch.number,
                    "orderNo": visible["orderNo"],
                    "product": line.product_name,
                    "mode": x.mode,
                    "state": x.state,
                    "quantity": x.quantity,
                    "received": x.received,
                    "events": x.events,
                    "createdAt": iso(x.created_at),
                    "sourceArea": names[x.source_area_id],
                    "targetArea": names[x.target_area_id],
                    "sourceTaskId": x.source_id if outgoing else None,
                    "targetTaskId": x.target_id if incoming else None,
                }
            )

    def task_record(self, t, batch, order, line):
        if t.station_id not in self.stations:
            return
        if self.actor.parts and not self.actor.permits(t.station_id, "tasks.read"):
            return
        station = self.stations[t.station_id]
        basic = {
            "id": t.id,
            "name": t.name,
            "stationId": station.id,
            "stationCode": station.code,
            "state": t.state,
            "done": t.done,
        }
        public = {
            **basic,
            "batchId": batch.id,
            "batchNo": batch.number,
            "quantity": batch.quantity,
            "orderId": order.id,
            "orderNo": order.number,
        }
        if t.operator_id:
            public["operator"] = self.people[t.operator_id]
        self.work[t.id] = public
        self.details[t.id] = (t, batch, line)
        return basic

    def order_data(self, order):
        items = []
        links = {}
        states = set()
        versions = set()
        ids = set()
        refs = []
        for line in self.lines[order.id]:
            lots = []
            for batch in self.batches[line.id]:
                self.lot_rows[batch.id] = batch
                v = self.versions[batch.version_id]
                version = v.version
                versions.add(version)
                tasks = self.tasks[batch.id]
                steps = []
                for task in tasks:
                    states.add(task.state)
                    ids.add(task.station_id)
                    step = self.task_record(task, batch, order, line)
                    if step:
                        links[task.station_id] = {"id": task.station_id, "code": step["stationCode"]}
                        steps.append(step)
                hold = batch.eligible - batch.good if tasks and tasks[-1].state == "pendingInspection" else 0
                lot = {
                    "id": batch.id,
                    "batchNo": batch.number,
                    "quantity": batch.quantity,
                    "tasks": steps,
                    "hold": hold,
                    "good": batch.good,
                    "frozen": batch.frozen,
                    "released": batch.released,
                    "shipped": batch.shipped,
                    "available": 0 if batch.technical_hold else batch.released - batch.shipped,
                }
                if self.can("packages.read"):
                    lot.update(packageId=v.package_id, packageCode=version, drawing=v.drawing)
                if (
                    tasks
                    and tasks[-1].id in self.work
                    and self.actor.permits(tasks[-1].station_id, "quality.decide")
                ):
                    self.quality_lots.append((order, line, lot, tasks[-1].id))
                refs.append(
                    (
                        v.package_id,
                        {
                            "id": batch.id,
                            "batchNo": batch.number,
                            "quantity": batch.quantity,
                            "orderId": order.id,
                        },
                    )
                )
                lots.append(lot)
            item = {
                "id": line.id,
                "productId": line.product_id,
                "productName": line.product_name,
                "batches": lots,
                **totals(lots, line.quantity),
            }
            if self.history:
                item["unplanned"] = line.quantity - sum(
                    b.quantity for b in self.batches[line.id] if not b.purpose
                )
            if lots and len({b.version_id for b in self.batches[line.id]}) == 1:
                version_id = self.batches[line.id][0].version_id
                item.update(versionId=version_id, version=self.versions[version_id].version)
            items.append(item)
        if self.actor.parts and not all(self.actor.permits(sid, "orders.read") for sid in ids):
            return
        if not ids.issubset(self.stations) or not visible(self.actor, {"stations": list(links.values())}):
            return
        for pid, data in refs:
            self.package_batches[pid].append(data)
        quantity = sum(line["quantity"] for line in items)
        summary = totals(items, quantity)
        risks = []
        paused = any(self.lot_rows[b["id"]].technical_hold for line in items for b in line["batches"])
        if paused:
            risks.append({"code": "blocked", "label": "技术暂停"})
        if "blocked" in states:
            risks.append({"code": "blocked", "label": "工序暂停"})
        if summary["frozen"]:
            risks.append({"code": "hold", "label": "质量冻结"})
        if summary["hold"]:
            risks.append({"code": "review", "label": "待检验"})
        if not order.delivered:
            if order.forecast and order.forecast > order.due:
                late = (date.fromisoformat(order.forecast) - date.fromisoformat(order.due)).days
                risks.append(
                    {
                        "code": "late",
                        "label": f"预计晚 {late} 天",
                    }
                )
            days = (date.fromisoformat(order.due) - date.fromisoformat(self.actor.business_date)).days
            if days < 0:
                risks.append({"code": "overdue", "label": f"逾期 {-days} 天"})
            elif days <= 3:
                risks.append({"code": "dueSoon", "label": "今日交期" if not days else f"距交期 {days} 天"})
        if order.delivered:
            stage, state = "delivered", "delivered"
        elif "blocked" in states or summary["frozen"] or paused:
            stage, state = "production", "blocked"
        elif summary["good"] == quantity:
            stage, state = "complete", "completed"
        elif not states:
            # A saved private draft never enters the board. A registered order
            # advances to technical preparation on submission for review.
            waiting = {line["productId"] for line in items} - self.prepared
            if not waiting:
                stage, state = "arrange", "ready"
            else:
                submitted = any(v.state != "draft" for pid in waiting for v in self.routes.get(pid, ()))
                stage, state = ("prepare" if submitted else "register"), "registered"
        elif "pendingInspection" in states:
            stage, state = "production", "pendingInspection"
        elif states <= {"waiting", "ready"}:
            stage, state = "arrange", "ready"
        else:
            stage, state = "production", "inProgress"
        public = {
            "id": order.id,
            "orderNo": order.number,
            "customer": {"id": order.customer_id, "name": self.customers[order.customer_id]},
            "productName": items[0]["productName"] + (f" 等 {len(items)} 项" if len(items) > 1 else ""),
            "quantity": quantity,
            "good": summary["good"],
            "shipped": summary["shipped"],
            "state": state,
            "stage": stage,
            "stations": list(links.values()),
            "due": order.due,
            "registeredOn": order.registered,
            "risks": risks,
        }
        if order.delivered:
            public["deliveredOn"] = order.delivered
        if len(versions) == 1:
            public["processVersion"] = next(iter(versions))
        self.orders[order.id] = (public, items, order.note)
        self.plans[order.id] = order

    def schedule(self, order, items, complete):
        records = [e for line in items for batch in line["batches"] for e in self.traces[batch["id"]]]
        tz = ZoneInfo(self.actor.timezone)

        def dates(kind):
            return [
                datetime.fromisoformat(e["at"]).astimezone(tz).date().isoformat()
                for e in records
                if e["kind"] == kind
            ]

        return {
            key: value
            for key, value in {
                "planStart": order.plan_start,
                "planEnd": order.plan_end,
                "forecast": order.forecast,
                "actualStart": min(dates("claim"), default=None),
                "actualEnd": max(dates("report"), default=None) if complete else None,
            }.items()
            if value
        }

    def detail(self, order_id):
        public, items, _ = self.orders[order_id]
        return {**public, "revision": str(self.revision), "items": items}

    def review_restriction(self, batch, task):
        # Match quality.inspect, including upstream reports outside the final station's history.
        plan = self.versions[batch.version_id].inspection or {}
        if (
            self.indexed
            or not plan.get("independent")
            or not self.actor.permits(task.station_id, "quality.decide")
        ):
            return {}
        if batch.id in self.my_reports:
            return {"reviewConflict": "reported"}
        if task.operator_id == self.actor.person_id:
            return {"reviewConflict": "assigned"}
        return {}

    def first_state(self, tid):
        task, batch, _ = self.details[tid]
        if not batch.first_article or task.sequence != batch.entry_sequence:
            return {}
        # The compact workspace keeps just the newest trace, often the re-submission.
        retry = batch.first_article == "pending" and any(
            e["kind"] == "first.reject" and e["taskId"] == tid for e in self.traces[batch.id]
        )
        return {"firstArticle": batch.first_article, "firstRetest": retry}

    def lot_evidence(self, lot, *, restricted=False):
        b = self.lot_rows[lot["id"]]
        origin = self.lot_rows.get(b.origin_id)
        return {
            "purpose": b.purpose,
            "originNo": origin.number if origin and not restricted else None,
            "scrapped": b.scrapped,
            "diverted": b.diverted,
            "eligible": b.eligible,
            "toReplace": 0
            if restricted
            else b.scrapped
            - sum(
                x.quantity
                for x in self.batches[b.line_id]
                if x.origin_id == b.id and x.purpose == "replacement"
            ),
            "firstArticle": b.first_article,
            "opening": b.opening if not restricted else None,
            "inspection": self.versions[b.version_id].inspection,
            **(self.review_restriction(b, self.tasks[b.id][-1]) if self.tasks[b.id] else {}),
        }

    def live_orders(self):
        data = {}
        if self.cancelled:
            data["cancelledOrders"] = self.cancelled
        if self.can("quality.decide"):
            # Final-station inspection authority does not convey the full order,
            # customer details, other stations' history, or authority to ship.
            data["inspections"] = [
                {
                    "orderNo": o.number,
                    "productName": line.product_name,
                    "batch": {
                        **lot,
                        **self.lot_evidence(lot, restricted=True),
                        "technicalHold": self.lot_rows[lot["id"]].technical_hold,
                        "tasks": [{**lot["tasks"][-1], **self.first_state(last_id)}],
                        "records": [e for e in self.traces[lot["id"]] if e["taskId"] == last_id],
                    },
                }
                for o, line, lot, last_id in self.quality_lots
                if o.id not in self.orders
            ]
        if self.can("orders.read"):
            data["orders"] = []
            for oid, (public, items, note) in self.orders.items():
                if self.can("orders.detail"):
                    row = self.detail(oid)
                    plan = self.plans[oid]
                    row.update(
                        reference=plan.reference,
                        planner=plan.planner,
                        schedule=self.schedule(plan, items, row["quantity"] == row["good"]),
                    )
                    row["note"] = note
                    row["adjustments"] = plan.adjustments or []
                    row["outstanding"] = row["quantity"] - row["shipped"]
                    row["available"] = sum(item["available"] for item in items)
                    row["scrapped"] = sum(b.scrapped for line in items for b in self.batches[line["id"]])
                    row["deliveries"] = [
                        {
                            "id": doc.id,
                            "lineId": line["id"],
                            "product": line["productName"],
                            "number": doc.number,
                            "drawing": doc.drawing,
                            "shippedOn": doc.shipped_on,
                            "quantity": sum(x["quantity"] for x in doc.allocations),
                            "allocations": doc.allocations,
                            "adjustments": doc.adjustments or [],
                            "actor": doc.actor,
                            "at": iso(doc.recorded_at),
                            "note": doc.note,
                        }
                        for line in items
                        for doc in self.deliveries.get(line["id"], [])
                    ]
                    row["items"] = [
                        {
                            **line,
                            "batches": [
                                {
                                    **b,
                                    **self.lot_evidence(b),
                                    "tasks": [{**t, **self.first_state(t["id"])} for t in b["tasks"]],
                                    "versionId": self.lot_rows[b["id"]].version_id,
                                    "technicalHold": self.lot_rows[b["id"]].technical_hold,
                                    "records": self.traces[b["id"]],
                                }
                                for b in line["batches"]
                            ],
                        }
                        for line in items
                    ]
                    data["orders"].append(row)
                else:
                    data["orders"].append(public)
        if self.can("tasks.read"):
            data["transfers"] = self.transfers
            data["tasks"] = []
            for tid, row in self.work.items():
                t, batch, line = self.details[tid]
                v = self.versions[batch.version_id]
                local = self.actor.at_station(t.station_id)
                operation = next((step for step in v.operations if step["id"] == t.operation_id), {})
                shared = set(common_ids(v))
                data["tasks"].append(
                    {
                        **row,
                        "areaId": self.stations[t.station_id].area_id,
                        "operatorId": t.operator_id,
                        "product": line.product_name,
                        "version": v.version,
                        "drawing": v.drawing,
                        "step": t.sequence + 1,
                        "purpose": batch.purpose,
                        "firstArticle": None,
                        **self.first_state(tid),
                        **self.review_restriction(batch, t),
                        "inspection": v.inspection
                        if t.sequence == batch.entry_sequence and batch.first_article
                        else None,
                        "stepCount": len(v.operations),
                        "operationId": t.operation_id,
                        "operationCode": operation.get("code") or f"OP{(t.sequence + 1) * 10}",
                        "technicalHold": batch.technical_hold,
                        "requirements": t.requirements,
                        "uses": self.usage(tid)["uses"] if self.can("snapshots.read") else [],
                        "files": [
                            {
                                **self.file_info(self.files[fid]),
                                "scope": "common" if fid in shared else "operation",
                            }
                            for fid in (
                                [] if self.indexed else task_files(v, t.operation_id, self.program_ids)
                            )
                            if local.can_view_file(fid) and may_read_task_files(local, t)
                        ],
                        "legacyPrograms": bool(self.program_ids.intersection(shared)),
                        "requiredTypes": operation.get("requiredTypes", []),
                        "records": [event for event in self.traces[batch.id] if event["taskId"] == tid],
                    }
                )
        return data
