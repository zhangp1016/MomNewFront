"""Factory audit lookup must share the workspace access boundary and revision."""

from test_factory import BASE, SECRET, SHOP, STAFF, STATION, checked, http, me, workspace, write
from test_factory import site as _site

site = _site


async def test_audit_pages_share_scope_and_snapshot(site):
    app, admin = site
    await write(admin, "station.save", **STATION)
    await write(admin, "station.save", **{**STATION, "code": "CNC-02", "x": 6})
    await write(admin, "person.save", **STAFF)
    data = await workspace(admin)
    path = SHOP + "/audit/page"
    body = {"revision": data["revision"], "page": 1, "size": 2}
    first = await checked(admin.post(path, json=body))
    last = await checked(admin.post(path, json={**body, "page": 999}))
    assert first["total"] == last["total"] == 3
    assert last["page"] == 2
    records = first["items"] + last["items"]
    assert [r["revision"] for r in records] == [e["revision"] for e in data["changes"]]
    assert all(set(e) == {"actor", "at", "description", "revision"} for e in records)

    answer = await checked(admin.post(path, json={**body, "q": records[0]["description"], "size": 1}))
    assert answer["items"] == records[:1]
    empty = await checked(admin.post(path, json={**body, "page": 5, "q": "%_"}))
    assert empty["total"] == 0 and empty["items"] == [] and empty["page"] == 1
    await checked(admin.post(path, json={**body, "revision": 0}), 409)
    await checked(admin.post(path.replace("main", "outside"), json=body), 403)
    for extra in ({"size": 0}, {"size": 101}, {"page": 0}, {"q": "字" * 121}, {"field": "actor_id"}):
        await checked(admin.post(path, json={**body, **extra}), 422)
    async with http(app) as worker:
        login = {"workshop": "main", "login": STAFF["login"], "password": SECRET}
        await checked(worker.post(BASE + "/account/login", json=login), 204)
        await me(worker)
        await checked(worker.post(path, json=body), 403)
