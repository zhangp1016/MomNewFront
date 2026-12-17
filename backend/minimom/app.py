"""Service composition. Normal startup never connects a preview provider or applies migrations."""

import asyncio
from collections.abc import Mapping
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy.exc import SQLAlchemyError

from .config import API, ROOT, Settings, preview_settings
from .contracts import contracts
from .db import Database
from .errors import Problem
from .http import install_http
from .identity.api import Principal
from .identity.api import router as identity
from .modules import MODULES, READS, Reader
from .reads import Gateway, routes


def create_app(settings: Settings | None = None, *, readers: Mapping[str, Reader] | None = None) -> FastAPI:
    return _compose(settings or Settings(), readers or {})


def create_preview(port: int = 8101, *, web: bool = False) -> FastAPI:
    # The preview has its own in-memory DB, ephemeral sessions, and no external adapters.
    from .preview.provider import Examples

    sample = Examples()
    return _compose(preview_settings(port, web), dict.fromkeys(MODULES, sample), sample=sample)


def _compose(settings: Settings, readers: Mapping[str, Reader], *, sample=None) -> FastAPI:
    db = Database(settings)
    preview = sample is not None

    @asynccontextmanager
    async def lifespan(service: FastAPI):
        try:
            if preview:
                await db.migrate()
                service.state.sample_member = await sample.seed(db)
            yield
        finally:
            await db.close()

    app = FastAPI(
        title="MiniMOM API",
        version="0.1.0",
        lifespan=lifespan,
        openapi_url="/openapi.json" if settings.environment == "local" else None,
        docs_url=None,
        redoc_url=None,
        redirect_slashes=False,
    )
    app.state.database = db
    app.state.settings = settings
    app.state.preview = preview
    app.state.sample_date = sample.date if preview else None
    app.state.gateway = Gateway(db, readers)

    install_http(app, settings, preview)

    @app.get("/health/live", tags=["health"])
    async def live() -> dict:
        return {"status": "live"}

    @app.get("/health/ready", tags=["health"])
    async def ready() -> dict:
        try:
            async with asyncio.timeout(2):
                if await db.ready():
                    return {"status": "ready"}
        except (TimeoutError, SQLAlchemyError, OSError):
            pass
        raise Problem(503, "storage_not_ready")

    @app.get(API + "/capabilities", tags=["identity"])
    async def capabilities(request: Request, actor: Principal) -> dict:
        if request.query_params:
            raise Problem(422, "invalid_query")
        return {
            "mode": "preview" if preview else "service",
            "reads": {
                op: action.module in readers for op, action in READS.items() if action.grant in actor.grants
            },
            "businessWrites": False,
            "assistant": {"mode": "client-rules", "modelConnected": False},
        }

    app.include_router(identity)
    app.include_router(routes())
    original = app.openapi

    def spec():
        if not app.openapi_schema:
            schema = contracts().document(original(), API, settings.cookie)
            schema["paths"][API + "/capabilities"]["get"]["security"] = [{"session": []}]
            app.openapi_schema = schema
        return app.openapi_schema

    app.openapi = spec
    if settings.serve_ui:
        mount_ui(app)
    return app


def mount_ui(app: FastAPI) -> None:
    build = ROOT / "dist-api"
    index = build / "index.html"
    if not index.is_file() or '<meta name="minimom-client" content="api">' not in index.read_text():
        raise RuntimeError("Build the API-only UI first: npm run build:api")
    app.mount("/assets", StaticFiles(directory=build / "assets"), name="assets")

    @app.get("/", include_in_schema=False)
    async def ui() -> FileResponse:
        return FileResponse(index, media_type="text/html")
