import logging

import pytest
from sqlalchemy import select, update

from minimom.identity.tables import Audit, LoginSession

ME = "/api/v1/me"
SIGN = "/api/v1/session"
SHOP = "/api/v1/workshops/ws-7"


async def test_origin_host_and_session_methods(visitor):
    assert (await visitor.post(SIGN, json={}, headers={"Origin": "https://other.invalid"})).status_code == 403
    assert (await visitor.post(SIGN, json={}, headers={"Origin": ""})).status_code == 403
    assert (await visitor.get(ME, headers={"Host": "example.invalid"})).status_code == 400
    assert (await visitor.get(ME, headers={"Sec-Fetch-Site": "cross-site"})).status_code == 403
    assert (await visitor.post(SIGN, content=b"{}")).status_code == 415
    assert (await visitor.post(SIGN, json={"extra": "x" * 600})).status_code == 413
    assert (await visitor.post(SIGN, json={"role": "owner"})).status_code == 422
    assert (await visitor.post(SIGN + "?ticket=not-a-code", json={})).status_code == 422
    assert (await visitor.post(SIGN, json={"ticket": "not-a-code"})).status_code == 422
    assert (await visitor.post(SIGN, json={})).status_code == 204
    assert (await visitor.post(SHOP + "/orders", json={})).status_code == 405
    assert (await visitor.delete(SIGN, headers={"Origin": "https://other.invalid"})).status_code == 403
    assert (await visitor.get(ME)).status_code == 200
    del visitor.headers["origin"]
    assert (await visitor.delete(SIGN)).status_code == 403


async def test_session_rotation_expiry_and_audit(preview, client):
    config = preview.state.settings
    db = preview.state.database
    old_cookie = client.cookies[config.cookie]
    login = await client.post(SIGN, json={})
    assert login.status_code == 204 and client.cookies[config.cookie] != old_cookie
    assert (await client.get(ME, headers={"Cookie": f"{config.cookie}={old_cookie}"})).status_code == 401
    async with db.transaction() as session:
        assert (await session.scalars(select(LoginSession))).one()
        entry = (
            await session.scalars(
                select(Audit).where(
                    Audit.event == "session.created", Audit.request_id == login.headers["x-request-id"]
                )
            )
        ).one()
        assert entry.person_id == "user-4" and entry.workshop_id == "ws-7"
        await session.execute(update(LoginSession).values(expires_at=0))
    assert (await client.get(ME)).status_code == 401
    assert (await client.get(SHOP + "/orders")).status_code == 401


async def test_public_errors_and_logs_do_not_echo_inputs(preview, client, caplog):
    caplog.set_level(logging.INFO, logger="minimom.http")
    marker = "PRIVATE-QUERY-CONTENT"
    token = client.cookies[preview.state.settings.cookie]
    responses = [
        await client.get(SHOP + "/orders", params={"invalid": marker}),
        await client.post(SIGN, json={"unknown": marker}),
        await client.get("/api/v1/unknown/" + marker),
    ]
    assert [r.status_code for r in responses] == [422, 422, 404]
    for result in responses:
        assert result.json()["error"]["requestId"] == result.headers["x-request-id"]
        assert marker not in result.text and token not in result.text
        assert result.headers["x-content-type-options"] == "nosniff"
        assert "access-control-allow-origin" not in result.headers
    logs = "".join(r.message for r in caplog.records if r.name.startswith("minimom"))
    assert all(r.headers["x-request-id"] in logs for r in responses)
    assert token not in logs and marker not in logs


@pytest.mark.parametrize("failure", ["workshop", "station", "attribute", "file", "time", "exception"])
async def test_untrusted_projection_cannot_leave_service(preview, client, failure, caplog):
    gateway = preview.state.gateway
    adapter = gateway.readers["engineering"]

    class Invalid:
        async def read(self, actor, query, db):
            data = await adapter.read(actor, query, db)
            if failure == "workshop":
                data["workshopId"] = "private-out-of-scope"
            if failure == "station":
                data["item"]["operations"][0]["stationId"] = "private-out-of-scope"
            if failure == "attribute":
                data["item"]["files"][0]["secret"] = "private-out-of-scope"
            if failure == "file":
                data["item"]["files"][0]["id"] = "private-out-of-scope"
            if failure == "time":
                data["asOf"] = "2026-12-16T10:18:20"  # No offset, so it cannot be compared safely.
            if failure == "exception":
                raise RuntimeError("private-out-of-scope")
            return data

    gateway.readers["engineering"] = Invalid()
    result = await client.get(SHOP + "/versions/version-5")
    assert result.status_code == (500 if failure == "exception" else 502)
    assert "private-out-of-scope" not in result.text + caplog.text
    assert "item" not in result.json()
