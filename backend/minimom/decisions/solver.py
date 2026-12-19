"""Deterministic list scheduling with resource mutexes and explicit missing-data outcomes."""

from collections import defaultdict
from heapq import heappop, heappush

from .assumptions import Target
from .calendar import Calendar
from .routes import chains


def queue(paths, cal, focus=None):
    # A running task, including a paused one, owns its machine before any reorder.
    pending = []
    free = defaultdict(int)
    unknown = set()
    owners = defaultdict(set)
    positions = {tid: i for i, tid in enumerate(cal.profile.queue)}
    for p in paths:
        for step in p.steps:
            if step.locked:
                for k in step.resources:
                    if k != "first":
                        owners[k].add(p.batch)

    def rank(p, step):
        rank = positions.get(step.task, len(positions))
        return (0 if step.locked else 1, p.order != focus, rank, p.due, p.order_number, p.number)

    def offer(idx, step_idx, earliest):
        p = paths[idx]
        if step_idx >= len(p.steps):
            return
        step = p.steps[step_idx]
        heappush(
            pending, (0 if step.locked or step.continuation else 1, earliest, rank(p, step), idx, step_idx)
        )

    for idx, p in enumerate(paths):
        for step in p.steps:
            if step.locked and any(len(owners[k]) > 1 for k in step.resources):
                p.gaps.append("同一资源有多项已开工任务，需核对占用")
        if p.gaps:
            for step in p.steps:
                if step.locked:
                    unknown.update(k for k in step.resources if k != "first")
        else:
            offer(idx, 0, p.earliest)
    while pending:
        _, earliest, _, idx, step_idx = heappop(pending)
        p = paths[idx]
        step = p.steps[step_idx]
        if unknown.intersection(step.resources):
            p.gaps.append(step.name + " 前序占用结束时间待核实")
            continue
        earliest_start = max([earliest] + [free[k] for k in step.resources])
        start, end = cal.forward(earliest_start, step.minutes, step.station)
        if end is None:
            p.gaps.append(step.name + " 超出一年试算范围")
            unknown.update(step.resources)
            continue
        if start > earliest:
            offer(idx, step_idx, start)
            continue
        if step.valid and cal.local(end).date().isoformat() > step.valid:
            p.gaps.append(step.name + " 量检具有效期不足")
            if step.locked:
                unknown.update(step.resources)
            continue
        step.start, step.end = start, end
        for k in step.resources:
            free[k] = end
        offer(idx, step_idx + 1, end)


def deadlines(paths, limits, cal):
    """Latest start assuming the other jobs keep their reserved slots, not an optimality claim."""
    busy = defaultdict(list)
    for path in paths:
        for step in path.steps:
            if step.end is None or step.start == step.end:
                continue
            for key in step.resources:
                busy[key].append((step.start, step.end, path.batch))
    for path in paths:
        last = limits[path.order]
        # Where the only unknown is a release/recovery, compute a necessary
        # (never sufficient) deadline for this batch. Do not schedule the wait.
        if len(path.gaps) != len(path.waits) or last is None or not cal.windows:
            continue
        if not path.steps and not path.waits:
            continue
        for step in reversed(path.steps):
            if step.minutes is None:
                last = None
                break
            while True:
                start = cal.backward(last, step.minutes, step.station)
                if start is None or not step.minutes:
                    break
                overlap = [
                    s
                    for k in step.resources
                    for s, e, b in busy[k]
                    if b != path.batch and s < last and start < e
                ]
                if not overlap:
                    break
                last = min(overlap)
            last = start
            if last is None:
                break
        path.latest = last


def compact_steps(paths, cal):
    return [
        dict(
            batch=p.number,
            name=s.name,
            source=s.source,
            minutes=s.minutes,
            start=cal.show(s.start),
            end=cal.show(s.end),
            locked=s.locked,
            quantity=s.quantity,
            taskId=s.task,
        )
        for p in paths
        for s in p.steps
    ]


def schedule(floor, cfg, at, priority=None, alternate=None):
    cal = Calendar(cfg, floor.zone, at)
    targets = {t.orderId: t for t in cfg.targets}
    limits = {}
    for oid, row in floor.rows.items():
        goal = targets.setdefault(oid, Target(orderId=oid))
        limits[oid] = cal.due_limit(row["due"], goal)
    paths, gaps = chains(floor, cal, priority, alternate)
    queue(paths, cal, priority)
    deadlines(paths, limits, cal)
    results = []
    by_order = defaultdict(list)
    for p in paths:
        by_order[p.order].append(p)
        gaps[p.order].extend(p.gaps)
    for oid, row in floor.rows.items():
        jobs = by_order[oid]
        todo = list(dict.fromkeys(gaps[oid]))
        target = targets[oid]
        latest = min((p.latest for p in jobs if p.latest is not None), default=None)
        if todo or any(p.latest is None and p.steps for p in jobs) or row["unplanned"] or row["conflict"]:
            latest = None
        ready = None
        if not todo:
            ready = max(
                [cal.now]
                + [p.earliest for p in jobs]
                + [s.end for p in jobs for s in p.steps if s.end is not None]
            )
        delivery = cal.delivery(ready, target) if ready is not None else None
        if target.aim != "ready" and not cal.cutoffs:
            todo.append("缺少有效出库窗口")
        if target.aim == "arrival" and target.leadDays is None:
            todo.append("未确认运输天数")
        if ready is not None and delivery is None and not todo:
            todo.append("一年内无可用出库窗口")
        goal = limits[oid]
        margin = goal - ready if ready is not None and goal is not None else None
        verdict = "unknown"
        if delivery is not None:
            local = cal.local(delivery)
            late = local.date().isoformat() > row["due"] or (
                local.date().isoformat() == row["due"]
                and target.time is not None
                and local.strftime("%H:%M") > target.time
            )
            verdict = "late" if late else "within"
        when = cal.show(delivery)
        results.append(
            dict(
                id=oid,
                number=row["number"],
                due=row["due"],
                manual=row["manual"],
                focus=row["issues"][0]["label"] if row["issues"] else "",
                overdue=row["days"] < 0,
                available=row["available"],
                outstanding=row["outstanding"],
                aim=target.aim,
                time=target.time,
                deadline=cal.show(goal),
                ready=cal.show(ready),
                delivery=when,
                margin=margin,
                latest=cal.show(latest),
                waitLimits=[
                    dict(batch=p.number, conditions=p.waits, by=cal.show(p.latest), passed=p.latest < cal.now)
                    for p in jobs
                    if p.waits and p.latest is not None
                ],
                verdict=verdict,
                gaps=todo,
                requires=list(dict.fromkeys(v for p in jobs for v in p.requires)),
                steps=compact_steps(jobs, cal),
            )
        )
    return results
