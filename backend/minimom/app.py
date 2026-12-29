"""Service composition. Normal startup never connects a preview provider or applies migrations."""

import asyncio
from collections.abc import Mapping
from contextlib import asynccontextmanager, nullcontext

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError

from . import conversations, model_planner, model_service
from .config import API, Settings, preview_settings
from .contracts import contracts
from .db import Database
from .decisions import api as decisions
from .errors import Problem
from .factory import (
    accounts,
    catalog,
    commands,
    devices,
    files,
    imports,
    programs,
    protocol_api,
    read,
    wallboard,
)
from .factory.tables import Workspace
from .http import install_http
from .identity.api import Principal
from .identity.api import router as identity
from .mdc.profiles import local_sources
from .modules import MODULES, READS, Reader
from .reads import Gateway, routes


def create_app(settings: Settings | None = None, *, readers: Mapping[str, Reader] | None = None) -> FastAPI:
    if readers is not None:
        return _compose(settings or Settings(), readers)
    provider = read.FactoryReader()
    from .experience import mount

    service = _compose(settings or Settings(), dict.fromkeys(MODULES, provider), factory=True)
    mount(service, create_app)
    return service


def create_preview(port: int = 8101, *, web: bool = False) -> FastAPI:
    # The preview has its own in-memory DB, ephemeral sessions, and no external adapters.
    from .preview.provider import Examples

    sample = Examples()
    return _compose(preview_settings(port, web), dict.fromkeys(MODULES, sample), sample=sample)


def _compose(settings: Settings, readers: Mapping[str, Reader], *, sample=None, factory=False) -> FastAPI:
    db = Database(settings)
    preview = sample is not None

    @asynccontextmanager
    async def lifespan(service: FastAPI):
        from .decisions.history import background
        from .rotation import daily_loop

        cleanup = asyncio.create_task(conversations.cleanup_loop(db)) if factory else None
        decisions_task = asyncio.create_task(background(db)) if factory else None
        backup = None
        try:
            if factory and settings.backup_directory is not None:
                backup = asyncio.create_task(daily_loop(db))
            if preview:
                await db.migrate()
                service.state.sample_member = await sample.seed(db)
            yield
        finally:
            for task in (cleanup, backup, decisions_task):
                if task:
                    task.cancel()
                    await asyncio.gather(task, return_exceptions=True)
            if child := getattr(service.state, "experience_app", None):
                for run in child.state.practices:
                    await run.state.database.close()
                await child.state.database.close()
            await db.close()

    app = FastAPI(
        title="MiniMOM API",
        version="0.99.68",
        lifespan=lifespan,
        openapi_url="/openapi.json" if settings.environment == "local" else None,
        docs_url=None,
        redoc_url=None,
        redirect_slashes=False,
    )
    app.state.database = db
    app.state.production_indexes = read.ProductionIndexes()
    app.state.settings = settings
    app.state.preview = preview
    app.state.factory = factory
    app.state.mdc_directory = settings.local_lab if factory else None
    app.state.mdc = local_sources(app.state.mdc_directory)
    # A local SQLite database has one writer. Queue simultaneous observations in arrival
    # order before they take a connection and start competing for BEGIN IMMEDIATE.
    app.state.telemetry_writer = asyncio.Lock() if db.engine.dialect.name == "sqlite" else nullcontext()
    app.state.machine_stats = {}
    app.state.sample_date = sample.date if preview else None
    app.state.gateway = Gateway(db, readers)
    app.state.planner = model_planner.create(settings) if factory else None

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
        connected = True
        if factory:
            async with db.sessions() as session:
                connected = (
                    await session.scalar(
                        select(Workspace.workshop_id).where(Workspace.workshop_id == actor.workshop_id)
                    )
                    is not None
                )
        return {
            "mode": "preview" if preview else "service",
            "reads": {
                op: connected and action.module in readers
                for op, action in READS.items()
                if action.grant in actor.grants
            },
            "businessWrites": factory
            and connected
            and any(not right.endswith(".read") and right != "orders.detail" for right in actor.grants),
            "assistant": await model_service.capability(request, actor)
            if factory and connected
            else {"mode": "client-rules", "modelConnected": False},
        }

    app.include_router(identity)
    app.include_router(routes())
    if factory:
        app.include_router(accounts.router)
        app.include_router(read.router)
        app.include_router(wallboard.router)
        app.include_router(catalog.router)
        app.include_router(commands.router)
        app.include_router(imports.router)
        app.include_router(files.router)
        app.include_router(devices.router)
        app.include_router(protocol_api.router)
        app.include_router(programs.router)
        app.include_router(model_planner.router)
        app.include_router(conversations.router)
        app.include_router(model_service.router)
        app.include_router(decisions.router)
    original = app.openapi

    def spec():
        if not app.openapi_schema:
            schema = contracts().document(original(), API, settings.cookie)
            for path, methods in schema["paths"].items():
                if path.startswith(API + "/workshops/"):
                    for method in methods.values():
                        method["security"] = [{"session": []}]
            schema["paths"][API + "/capabilities"]["get"]["security"] = [{"session": []}]
            if factory:
                schema["paths"][API + "/account/password"]["post"]["security"] = [{"session": []}]
                schema["paths"][API + "/account/scope"]["post"]["security"] = [{"session": []}]
            app.openapi_schema = schema
        return app.openapi_schema

    app.openapi = spec
    if settings.serve_ui:
        mount_ui(app)
    return app


def mount_ui(app: FastAPI) -> None:
    build = app.state.settings.ui_build
    index = build / "index.html"
    if not index.is_file() or '<meta name="minimom-client" content="api">' not in index.read_text():
        raise RuntimeError("Build the API-only UI first: npm run build:api")
    app.mount("/assets", StaticFiles(directory=build / "assets"), name="assets")

    @app.get("/", include_in_schema=False)
    async def ui():
        if app.state.factory:
            mode = (
                "active"
                if getattr(app.state, "training", False)
                else ("available" if getattr(app.state, "experience_app", None) else "off")
            )
            markers = (
                '<meta name="minimom-service" content="factory">'
                f'<meta name="minimom-experience" content="{mode}">'
            )
            if mode == "active":
                markers += (
                    f'<meta name="minimom-practice" content="{app.state.settings.exercise}">'
                    f'<meta name="minimom-demo-day" content="{app.state.demo_day}">'
                    f'<meta name="minimom-template-day" content="{getattr(app.state, "template_day", "")}">'
                )
            return HTMLResponse(index.read_text().replace("</head>", markers + "</head>"))
        return FileResponse(index, media_type="text/html")
