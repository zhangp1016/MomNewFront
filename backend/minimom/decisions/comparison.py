"""Compare a single hypothetical change with a fixed baseline. There are no business commands here."""

import hashlib
import json
from datetime import datetime

from ..factory.fields import ensure
from .assumptions import Target
from .calendar import Calendar
from .inputs import replacement_checks
from .solver import schedule

LABELS = {"baseline": "保留顺序", "priority": "优先插单", "alternate": "改用备选工位", "split": "分批沟通"}
RULE = "queue-1"


def choose(floor, saved, data):
    cfg = data.assumptions or saved
    if data.assumptions:
        floor.validate(cfg)
        signed = {t.orderId for t in saved.targets if t.partial}
        targets = [t.model_copy(update={"partial": t.partial and t.orderId in signed}) for t in cfg.targets]
        cfg = cfg.model_copy(update={"targets": targets, "alternates": saved.alternates})
    return cfg


def difference(before, after):
    def delta(field):
        a, b = before[field], after[field]
        if not a or not b:
            return None
        return int((datetime.fromisoformat(b) - datetime.fromisoformat(a)).total_seconds() / 60)

    return dict(
        id=before["id"],
        number=before["number"],
        before=before["ready"],
        after=after["ready"],
        original=before["delivery"],
        expected=after["delivery"],
        minutes=delta("ready"),
        deliveryMinutes=delta("delivery"),
        was=before["verdict"],
        now=after["verdict"],
    )


def partial(floor, trial, profile, cal):
    row = floor.rows[trial.focus]
    goal = next((r for r in profile.targets if r.orderId == trial.focus), Target(orderId=trial.focus))
    batches = [b for line in floor.orders[trial.focus]["items"] for b in line["batches"]]
    lot = next((b for b in batches if b["id"] == trial.batchId), None)
    ensure(lot, "not_found", 404)
    reasons = []
    if not goal.partial:
        reasons.append("未登记客户分批许可")
    if not lot.get("drawing"):
        reasons.append("需核实批次图版")
    if lot["technicalHold"]:
        reasons.append("存在技术暂停")
    if row["conflict"] or trial.quantity > lot["available"]:
        reasons.append("此批次已放行可交数量不足")
    if trial.quantity >= row["outstanding"]:
        reasons.append("分批数量应小于整单欠交量")
    if not cal.cutoffs:
        reasons.append("缺少出库窗口")
    window = cal.delivery(cal.now, Target(orderId=trial.focus))
    if window is None and cal.cutoffs:
        reasons.append("无可用出库窗口")
    return reasons, dict(
        batch=lot["batchNo"],
        drawing=lot.get("drawing"),
        quantity=trial.quantity,
        available=lot["available"],
        remaining=None if reasons else row["outstanding"] - trial.quantity,
        window=None if reasons else cal.show(window),
    )


def guidance(row, action, effects, reasons, part):
    delay = [d for d in effects if (d["minutes"] or 0) > 0]
    agenda = [f"{row['number']} 尚欠 {row['outstanding']} 件，当前有 {row['available']} 件符合交付数量条件。"]
    if reasons:
        agenda.append("暂不采用此方案，先核实" + "、".join(reasons[:3]) + "。")
    elif part:
        agenda.append(
            f"拟先核对 {part['batch']} 的 {part['quantity']} 件，余下 {part['remaining']} 件继续跟踪。"
        )
    else:
        agenda.append("建议与计划、现场及质检复核“" + action + "”所需条件。")
    if delay:
        agenda.append(
            "预计推后齐套的订单有" + "、".join(a["number"] for a in delay[:6]) + "，请确认交期影响。"
        )
    agenda.extend("请核实" + x + "。" for x in row["gaps"][:2])
    customer = "您好，关于这笔订单，"
    if part and not reasons:
        customer += f"我们正在核对首批 {part['quantity']} 件的发运条件，请确认分批接收安排。"
    elif row["available"] and not reasons:
        customer += "我们正在核对可交数量和发运安排。"
    else:
        customer += "我们正在核实剩余部分的交付安排。"
    customer += "具体数量和日期以双方最终确认为准。"
    return dict(internal="".join(agenda), customer=customer)


def compare(floor, saved, trial):
    ensure(saved.pilot, "decision_disabled")
    cfg = choose(floor, saved, trial)
    cal = Calendar(cfg, floor.zone, trial.at)
    ensure(floor.day == cal.today.isoformat(), "decision_expired")
    focus = trial.focus
    ensure(not focus or focus in floor.rows, "not_found", 404)
    action = trial.strategy
    before = schedule(floor, cfg, trial.at)
    baseline = {r["id"]: r for r in before}
    after = before
    reasons = []
    part = None
    alternate = None
    if action == "priority":
        if not any(
            t["orderId"] == focus
            and t["state"] in {"ready", "waiting"}
            and not t["done"]
            and not t.get("technicalHold")
            for t in floor.tasks.values()
        ):
            reasons.append("该单没有可前移的待开工工序")
        else:
            after = schedule(floor, cfg, trial.at, priority=focus)
    elif action == "alternate":
        rule, reasons = replacement_checks(floor, saved, focus, trial.taskId)
        if rule:
            alternate = {
                "reference": rule.reference,
                "extra": rule.extra,
                "station": floor.stations.get(rule.stationId, {}).get("code"),
            }
        if not reasons:
            after = schedule(floor, cfg, trial.at, alternate=rule)
            step = next(
                (s for r in after if r["id"] == focus for s in r["steps"] if s["taskId"] == trial.taskId),
                None,
            )
            if not step or not step["end"] or step["end"][:10] > rule.expires:
                reasons.append("备选工位的工时或有效期不足")
    elif action == "split":
        reasons, part = partial(floor, trial, cfg, cal)

    selected = next((r for r in after if r["id"] == focus), None)
    effects = [
        difference(baseline[r["id"]], r)
        for r in after
        if r["id"] == focus
        or any(r[k] != baseline[r["id"]][k] for k in ("ready", "delivery", "gaps", "steps"))
    ]
    if selected and action in {"alternate", "priority"}:
        if selected["gaps"]:
            reasons.extend(selected["gaps"])
        if any(d["now"] == "unknown" and d["was"] != "unknown" for d in effects):
            reasons.append("改变顺序会使其他订单的交付时间无法核实")
    result = dict(
        at=trial.at,
        zone=floor.zone,
        day=floor.day,
        rule=RULE,
        revision=trial.revision,
        version=trial.version,
        label=LABELS[action],
        strategy=action,
        focus=focus,
        baseline=before,
        alternative=after if after is not before else [],
        effects=effects if action != "baseline" else [],
        partial=part,
        alternate=alternate,
        blocked=list(dict.fromkeys(reasons)),
        example=trial.example,
        temporary=trial.assumptions is not None,
        uncovered=sum(r["verdict"] == "unknown" for r in after),
    )
    if selected:
        result["draft"] = guidance(selected, LABELS[action], effects, reasons, part)
    raw = json.dumps([result, trial.model_dump()], sort_keys=True, ensure_ascii=False, allow_nan=False)
    result["fingerprint"] = hashlib.sha256(raw.encode()).hexdigest()
    return result
