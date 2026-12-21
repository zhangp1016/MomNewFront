"""Fixed clock examples for the finite-capacity decision assistant."""

from datetime import datetime
from zoneinfo import ZoneInfo

import pytest
from pydantic import ValidationError

from minimom.decisions.assumptions import REQUIRED, Alternate, Settings, Trial
from minimom.decisions.calendar import Calendar
from minimom.decisions.comparison import compare
from minimom.decisions.inputs import Floor
from minimom.decisions.solver import schedule

ZONE = "Asia/Shanghai"
DAY = "2026-12-18"
AT = int(datetime.fromisoformat(DAY + "T13:00").replace(tzinfo=ZoneInfo(ZONE)).timestamp())


def example(*, parallel=False, locked=False):
    ops = {"orders": [], "tasks": [], "transfers": []}
    stations = {
        k: dict(id=k, code=k, kind="qc" if k == "QC" else "mill", area="main", active=True)
        for k in ("M", "B", "QC")
    }
    for oid, n in [("A", 5), ("B", 2)]:
        tasks = []
        for station in ("B" if oid == "B" and parallel else "M", "QC"):
            state = "waiting" if tasks else "running" if locked and oid == "A" else "ready"
            task = dict(
                id=oid + station,
                stationId=station,
                stationCode=station,
                done=0,
                orderId=oid,
                orderNo=oid,
                batchId=oid,
                batchNo=oid,
                quantity=n,
                name=station,
                state=state,
                technicalHold=None,
            )
            tasks.append(task)
            ops["tasks"].append(task)
        lot = dict(
            id=oid,
            batchNo=oid,
            quantity=n,
            eligible=n,
            good=0,
            frozen=0,
            released=0,
            shipped=0,
            available=0,
            drawing="A",
            tasks=tasks,
            technicalHold=None,
            records=[],
            purpose=None,
            firstArticle=None,
            toReplace=0,
        )
        line = dict(
            id=oid,
            productId=oid,
            productName=oid,
            batches=[lot],
            shipped=0,
            available=0,
            quantity=n,
            unplanned=0,
        )
        ops["orders"].append(
            dict(id=oid, orderNo=oid, items=[line], quantity=n, shipped=0, state="production", due=DAY)
        )
    floor = Floor.build(ops, DAY, ZONE, stations)
    profile = Settings(
        weekdays=[1, 2, 3, 4, 5],
        shifts=[dict(start="08:00", end="12:00"), dict(start="13:00", end="18:00")],
        rates=[dict(stationId=k, setup=0, unit=30) for k in ("M", "B")]
        + [dict(stationId="QC", productId=k, setup=0, unit=u) for k, u in (("A", 6), ("B", 15))],
        targets=[dict(orderId=k, aim="ready", time=t) for k, t in (("A", "16:30"), ("B", "15:00"))],
        release=0,
    )
    return floor, profile


def demo(strategy="priority", **kw):
    return Trial(revision=7, version=1, at=AT, focus="B", strategy=strategy, **kw)


def clock(row):
    return row["ready"][11:16]


def test_priority_includes_displaced_order_and_shared_inspection():
    f, cfg = example()
    result = compare(f, cfg, demo())
    assert [clock(r) for r in result["baseline"]] == ["16:00", "17:00"]
    assert [clock(r) for r in result["alternative"]] == ["17:00", "14:30"]
    assert [r["margin"] for r in result["alternative"]] == [-30, 30]
    assert [r["minutes"] for r in result["effects"]] == [60, -150]
    # The urgent order alone has 30 minutes of slack. The original job occupies M from 14:00.
    assert result["alternative"][1]["latest"][11:16] == "13:00"
    assert not result["blocked"]
    assert "A" in result["draft"]["internal"] and "A" not in result["draft"]["customer"]
    assert compare(f, cfg, demo()) == result


def test_qualified_alternate_and_permission_cannot_be_faked_by_trial():
    f, cfg = example()
    rule = Alternate(
        taskId="BM", stationId="B", extra=30, checked=list(REQUIRED), reference="OP-1", expires=DAY
    )
    proposal = cfg.model_copy(update={"alternates": [rule]})
    assert compare(f, cfg, demo("alternate", taskId="BM", assumptions=proposal))["blocked"]
    result = compare(f, proposal, demo("alternate", taskId="BM"))
    assert [clock(r) for r in result["alternative"]] == ["16:00", "15:00"]
    assert result["alternative"][1]["margin"] == 0
    assert not result["blocked"]
    rule.checked.remove("program")
    assert "程序适用未确认" in compare(f, proposal, demo("alternate", taskId="BM"))["blocked"]


def test_started_and_held_tasks_retire_previous_queue_and_alternate_choices():
    floor, profile = example()
    profile.alternates = [
        Alternate(taskId="BM", stationId="B", extra=30, checked=list(REQUIRED), reference="OP-1", expires=DAY)
    ]
    profile.queue = ["BM", "AM", "BQC"]
    floor.validate(profile)
    floor.tasks["BM"]["state"] = "running"
    floor.tasks["AM"]["technicalHold"] = True
    active = floor.current(profile)
    assert active.queue == ["BQC"] and not active.alternates
    assert len(profile.alternates) == 1 and len(profile.queue) == 3
    assert "尚无核准的备选工位记录" in compare(floor, active, demo("alternate", taskId="BM"))["blocked"]


def test_no_overlap_on_operator_shared_fixture_or_running_job():
    f, cfg = example(parallel=True)
    f.tasks["AM"]["operatorId"] = f.tasks["BB"]["operatorId"] = "person"
    assert [clock(r) for r in schedule(f, cfg, AT)] == ["16:00", "17:00"]
    f, cfg = example(parallel=True)
    cfg.rates[0].shared = cfg.rates[1].shared = "tool"
    assert [clock(r) for r in schedule(f, cfg, AT)] == ["16:00", "17:00"]
    f, cfg = example(locked=True)
    result = compare(f, cfg, demo())
    by_order = {r["id"]: r for r in result["alternative"]}
    assert {key: clock(row) for key, row in by_order.items()} == dict(A="16:00", B="17:00")
    assert by_order["A"]["steps"][0]["locked"]
    f.tasks["AM"]["state"] = "blocked"
    f.rows["A"]["issues"][0].update(code="blocked", label="工序暂停")
    stopped = {r["id"]: r for r in schedule(f, cfg, AT)}
    assert all(r["verdict"] == "unknown" for r in stopped.values())
    assert not stopped["A"]["ready"] and not stopped["A"]["delivery"] and not stopped["A"]["latest"]
    assert stopped["A"]["waitLimits"] == [
        dict(batch="A", conditions=["工序暂停"], by=DAY + "T13:30+08:00", passed=False)
    ]
    assert not stopped["B"]["waitLimits"]
    assert next(r for r in schedule(f, cfg, AT + 3600) if r["id"] == "A")["waitLimits"][0]["passed"]
    cfg.rates = []
    assert not any(r["waitLimits"] for r in schedule(f, cfg, AT))


def test_calendar_holidays_outages_and_no_invented_cutoff():
    f, cfg = example()
    cfg = Settings(
        **{
            **cfg.model_dump(),
            "closed": ["2026-12-21"],
            "closures": [{"stationId": "M", "start": DAY + "T14:00", "end": DAY + "T16:00"}],
        }
    )
    cal = Calendar(cfg, ZONE, AT)
    start, end = cal.forward(cal.now, 181, "M")
    assert cal.show(end) == "2026-12-22T08:01+08:00"
    assert cal.backward(end, 181, "M") == start
    assert cal.show(cal.forward(cal.parse(DAY + "T11:59"), 2)[1])[11:16] == "13:01"
    cfg.targets = []
    result = schedule(f, cfg, AT)
    assert result[0]["ready"] and not result[0]["delivery"] and result[0]["verdict"] == "unknown"
    cfg.dispatch = "17:00"
    assert schedule(f, cfg, AT)[0]["delivery"] == "2026-12-22T17:00+08:00"
    unknown = Settings(**{**cfg.model_dump(), "targets": [{"orderId": "A", "aim": "arrival"}]})
    assert "未确认运输天数" in schedule(f, unknown, AT)[0]["gaps"]
    assert schedule(f, Settings(), AT)[0]["verdict"] == "unknown"
    with pytest.raises(ValidationError):
        Settings(shifts=[dict(start="06:00", end="14:00"), dict(start="12:00", end="15:00")])


def test_bulk_is_consumed_only_once_and_tool_occupied_per_window():
    f, cfg = example(parallel=True)
    for t in ("AM", "BB"):
        f.tasks[t]["requirements"] = [dict(code="RM", resourceId="r", quantity=1)]
    f.stock["r"] = dict(
        bulk=True,
        active=True,
        assets=[
            dict(id="lot", code="raw", station=None, area=None, quantity=1, valid=None, state="available")
        ],
    )
    assert schedule(f, cfg, AT)[1]["verdict"] == "unknown"
    f.stock["r"]["bulk"] = False
    assert [clock(r) for r in schedule(f, cfg, AT)] == ["16:00", "17:00"]


def test_partial_requires_the_exact_batch_and_saved_permission():
    f, cfg = example()
    cfg.dispatch = "16:30"
    cfg.targets[1].partial = True
    assert compare(f, cfg, demo("split", batchId="B", quantity=1))["blocked"]
    f.lots["B"]["available"] = 1
    result = compare(f, cfg, demo("split", batchId="B", quantity=1))
    assert result["partial"]["remaining"] == 1 and not result["blocked"]
    cfg.targets[1].partial = False
    assert compare(f, cfg, demo("split", batchId="B", quantity=1))["blocked"]


def test_first_article_holds_station_and_only_charges_one_setup():
    f, cfg = example()
    f.tasks["AM"]["firstArticle"] = "pending"
    cfg.first = 25
    cfg.rates[0].setup = 10
    baseline = schedule(f, cfg, AT)
    steps = baseline[0]["steps"]
    assert [s["minutes"] for s in steps[:3]] == [40, 25, 120]
    assert steps[2]["start"] == steps[1]["end"]
    assert baseline[1]["steps"][0]["start"] >= steps[2]["end"]
    cfg.first = None
    a = schedule(f, cfg, AT)[0]
    assert a["latest"] is None and a["delivery"] is None and "首件确认缺工时" in a["gaps"]


def test_queued_second_operation_is_prioritized_at_the_same_time():
    f, cfg = example(parallel=True)
    cfg.rates[1].unit = 75
    cfg.queue = ["BQC"]
    rows = schedule(f, cfg, AT)
    assert [clock(r) for r in rows] == ["16:30", "16:00"]
    assert not rows[0]["steps"][0]["locked"]
    cal = Calendar(cfg, ZONE, AT)
    assert cal.due_limit("2031-05-07", cfg.targets[0]) is None


def test_shadow_windows_keep_missed_delays_exclude_unobserved_outcomes_and_deduplicate():
    from types import SimpleNamespace

    from minimom.decisions.history import review

    users = SimpleNamespace(timezone=ZONE, business_date="2026-12-23")

    def row(key, estimate, manual=None, aim="dispatch", due="2026-12-21"):
        return dict(
            id=key,
            number=key,
            due=due,
            manual=manual,
            available=0,
            outstanding=1,
            aim=aim,
            ready=None,
            delivery=estimate,
            verdict="unknown" if not estimate else "late",
            latest=None,
            focus="",
            gaps=[],
            signals=["due"] if key in {"a", "b"} else [],
        )

    forecast = [
        row("a", "2026-12-22T17:00", "2026-12-20"),
        row("b", None),
        row("c", "2026-12-23T17:00"),
        row("d", None, aim="arrival"),
        row("e", None),
        row("f", None, due="2026-12-24"),
    ]

    def actual(key, delivered=None, due="2026-12-21"):
        return dict(id=key, due=due, deliveredOn=delivered, items=[], outstanding=0 if delivered else 1)

    ops = dict(
        orders=[
            actual("a", "2026-12-23", "2026-12-23"),
            actual("b"),
            actual("c", "2026-12-21"),
            actual("d", "2026-12-22"),
            actual("f", due="2026-12-24"),
        ]
    )

    def rec(day, instant, choice=False):
        value = dict(day=day, rule="queue-1", rows=forecast)
        if choice:
            value["decision"] = dict(answer="adjust", focus="c", effects=[])
        return SimpleNamespace(
            id=str(instant),
            kind="choice" if choice else "shadow",
            recorded_at=instant,
            revision=1,
            profile_version=0,
            evidence=value,
        )

    data = review(
        [rec("2026-12-20", 2), rec("2026-12-18", 1), rec("2026-12-20", 3, True), rec("2026-12-20", 2)],
        ops,
        users,
    )
    for window in data["metrics"]:
        assert window["system"] == dict(
            total=3,
            delayed=2,
            estimated=2,
            warned=2,
            hit=1,
            coverage=67,
            precision=50,
            recall=50,
            error=1.5,
            finished=2,
        )
        assert window["manual"]["coverage"] == 33
        assert window["paired"]["total"] == 1
        assert window["breakdown"]["system"]["missing"] == 1
        assert window["breakdown"]["system"]["miss"] == 0
        assert window["breakdown"]["manual"]["miss"] == 1
        assert window["breakdown"]["system"]["falseAlarm"] == 1
        assert window["breakdown"]["system"]["unverified"] == 1
        assert window["breakdown"]["system"]["removed"] == 1
        assert window["changed"] == 1 and window["lateNow"] == 0 and window["helped"] == 1
    assert data["leadDays"] == 3
    assert [r["system"] for r in data["cases"]["items"]] == ["falseAlarm", "missing"]
    large = rec("2026-12-20", 2)
    large.evidence["rows"] = [{**forecast[0], "id": str(i)} for i in range(65)]
    page = review([large], ops, users, category="all", offset=64)
    assert page["cases"]["total"] == 65 and len(page["cases"]["items"]) == 1
    assert page["items"][0]["count"] == 65 and len(page["items"][0]["rows"]) == 20
    full = review([rec("2026-12-20", 2)], ops, users, category="all")
    assert len(full["cases"]["items"]) == 5
    forecast[0]["time"] = "11:00"
    forecast[2]["orderQuantity"] = 10
    unverified = review([rec("2026-12-20", 2)], ops, users, category="unverified")
    assert unverified["cases"]["total"] == 3
    assert unverified["metrics"][0]["system"]["total"] == 1
    assert [r["outcome"] for r in data["items"][0]["rows"]][-3:] == ["unverified", "removed", "pending"]


def test_return_reopens_an_already_delivered_order():
    from minimom.decisions.history import outcomes

    records = [
        dict(revision=i + 1, kind=kind, quantity=n, at=f"2026-12-2{i}T00:20:00+08:00")
        for i, (kind, n) in enumerate([("ship", 3), ("delivery.return", 1), ("ship", 1)])
    ]
    order = dict(
        id="A",
        due=DAY,
        deliveredOn="2026-12-22",
        items=[dict(batches=[dict(records=records)])],
        quantity=3,
        outstanding=0,
    )
    observed = outcomes({"orders": [order]}, ZONE)["A"]
    assert observed["reopened"] and observed["first"] == "2026-12-20" and observed["actual"] == "2026-12-22"
