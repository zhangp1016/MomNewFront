import json

import pytest
from pydantic import ValidationError
from sqlalchemy import update

from minimom.assistant import Proposal, ReadRun
from minimom.errors import Problem
from minimom.identity.service import current
from minimom.identity.tables import Membership


@pytest.mark.parametrize(
    "proposal",
    [
        {"operation": "orderDetail"},
        {"operation": "orderDetail", "order_id": "ord-26", "role": "planner"},
        {"operation": "listStations", "workshopId": "client-scope"},
        {"operation": "listOrders", "quantity": 100},
        {"operation": "listTasks", "order_id": "ord-26"},
        {"operation": "readPackage"},
        {"operation": "deliver"},
        {"operation": "http"},
    ],
)
def test_planner_input_is_closed(proposal):
    with pytest.raises(ValidationError):
        Proposal.model_validate(proposal)


async def test_read_budget_minimization_and_revocation(preview, client):
    db = preview.state.database
    token = client.cookies[preview.state.settings.cookie]

    async def resolve():
        async with db.sessions() as session:
            return await current(session, token, business_date=preview.state.sample_date)

    run = ReadRun(preview.state.gateway, await resolve(), resolve)
    result = await run.read({"operation": "orderDetail", "order_id": "ord-26"})
    assert result["lines"][0]["available"] == 4 and result["lines"][0]["batches"][0]["batchNo"] == "B02"
    assert "asOf" in result and "company-9" not in json.dumps(result)
    stations = await run.read({"operation": "listStations"})
    assert stations["items"][0]["quality"] == "stale"
    assert "operator" not in json.dumps(await run.read({"operation": "listTasks"}))
    assert (await run.read({"operation": "listOrders"}))["total"] == 1
    with pytest.raises(Problem, match="read_budget_exhausted"):
        await run.read({"operation": "listOrders"})

    other = ReadRun(preview.state.gateway, await resolve(), resolve)
    async with db.transaction() as session:
        await session.execute(update(Membership).values(grants=["orders.read"]))
    with pytest.raises(Problem, match="scope_changed"):
        await other.read({"operation": "orderDetail", "order_id": "ord-26"})
    restricted = ReadRun(preview.state.gateway, await resolve(), resolve)
    assert restricted.allowed == ("listOrders",)
    with pytest.raises(Problem, match="access_denied"):
        await restricted.read({"operation": "orderDetail", "order_id": "ord-26"})


async def test_no_public_model_or_write_endpoint(client):
    caps = (await client.get("/api/v1/capabilities")).json()
    assert caps["businessWrites"] is False
    assert caps["assistant"] == {"mode": "client-rules", "modelConnected": False}
    paths = (await client.get("/openapi.json")).json()["paths"]
    assert not any("assistant" in path for path in paths)
    assert all(set(verbs) == {"get"} for path, verbs in paths.items() if path != "/api/v1/session")
