"""Two people, several roles, one immutable set of inspection limits."""

from test_factory import STATION, http, workspace, write
from test_factory import site as _site
from test_workbench import PRODUCT, order_line, person

site = _site


async def test_independent_review_and_immutable_measurement_plan(site):
    app, a = site
    s = await write(a, "station.save", **STATION)
    pid = await write(a, "product.save", **PRODUCT)
    spec = await write(a, "resource.save", type="gauge", name="内径千分尺", code="GA", unit="把")
    gauge = await write(a, "asset.save", resourceId=spec, code="G-1", source="采购", location="质检")
    feature = dict(feature="配合孔", unit="mm", stage="both", lower="19.980", upper="20.020", samples=2)
    draft = dict(productId=pid, version="A.1", drawing="A", operations=[dict(name="精镗", stationId=s)])
    bad = await write(a, "version.save", **draft, inspection=dict(checks=[feature, feature]), expected=422)
    assert bad == "duplicate_check"
    vid = await write(a, "version.save", **draft, inspection=dict(independent=True, checks=[feature]))
    await write(a, "version.decide", id=vid, action="submit")
    assert await write(a, "version.decide", id=vid, action="approve", expected=403) == "independent_review"
    async with http(app) as q:
        await person(app, a, q, ["quality", "reviewer"])
        await write(q, "version.decide", id=vid, action="approve")
        await write(q, "version.decide", id=vid, action="publish")
        lid = await order_line(a, pid, 3)
        bid = await write(a, "batch.dispatch", lineId=lid, versionId=vid, number="B-A", quantity=3)
        task = (await workspace(a))["tasks"][0]
        assert task["firstArticle"] == "pending" and task["inspection"]["independent"]
        tid = task["id"]
        await write(a, "task.act", id=tid, action="claim")
        await write(a, "task.report", id=tid, quantity=1)
        assert (await workspace(a))["tasks"][0]["reviewConflict"] == "reported"
        assert "reviewConflict" not in (await workspace(q))["tasks"][0]
        first = dict(id=tid, decision="accept", reason="首件按图")
        assert await write(a, "task.first", **first, expected=403) == "independent_inspection"
        assert await write(q, "task.first", **first, expected=422) == "missing_measurements"
        row = dict(feature="配合孔", unit="mm", value="20.000")
        assert await write(q, "task.first", **first, measurements=[row], expected=422) == "gauge_required"
        row.update(gaugeId=gauge)
        assert await write(q, "task.first", **first, measurements=[row], expected=409) == "gauge_overdue"
        await write(a, "gauge.calibrate", id=gauge, certificate="GA-001", validUntil="2099-01-01")
        # Even an authorized inspector cannot widen an approved tolerance via a form.
        bad = dict(row, value="20.021", upper="21.00")
        assert await write(q, "task.first", **first, measurements=[bad], expected=409) == "out_of_tolerance"
        await write(q, "task.first", **first, measurements=[row])
        await write(a, "task.report", id=tid, quantity=2)
        final = dict(id=bid, action="pass", quantity=2)
        assert (
            await write(a, "batch.decide", **final, measurements=[row, row], expected=403)
            == "independent_inspection"
        )
        assert (
            await write(q, "batch.decide", **final, measurements=[row], expected=422)
            == "missing_measurements"
        )
        assert (
            await write(q, "batch.decide", **final, measurements=[row, bad], expected=409)
            == "out_of_tolerance"
        )
        assert (
            await write(q, "batch.decide", **final, measurements=[row, dict(row, unit="cm")], expected=422)
            == "check_unit"
        )
        await write(q, "batch.decide", **final, measurements=[row, dict(row, value="20.020")])
        await write(q, "batch.decide", id=bid, action="pass", quantity=1, measurements=[row])
        assert (
            await write(a, "batch.decide", id=bid, action="release", quantity=3, expected=403)
            == "independent_inspection"
        )
        assert (await workspace(a))["orders"][0]["items"][0]["batches"][0]["reviewConflict"] == "reported"
        await write(q, "batch.decide", id=bid, action="release", quantity=3)
        lot = (await workspace(a))["orders"][0]["items"][0]["batches"][0]
        measures = [m for r in lot["records"] for m in r["measurements"]]
        assert len(measures) == 4 and all(
            m["upper"] == "20.020" and m["gaugeCode"] == "G-1" for m in measures
        )
        assert lot["released"] == 3
