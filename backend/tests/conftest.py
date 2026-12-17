import pytest
from httpx import ASGITransport, AsyncClient

from minimom.app import create_preview


@pytest.fixture
async def preview():
    app = create_preview()
    async with app.router.lifespan_context(app):
        yield app


@pytest.fixture
async def visitor(preview):
    url = preview.state.settings.public_origin
    async with AsyncClient(
        transport=ASGITransport(app=preview), base_url=url, headers={"origin": url}
    ) as http:
        yield http


@pytest.fixture
async def client(visitor):
    assert (await visitor.post("/api/v1/session", json={})).status_code == 204
    return visitor
