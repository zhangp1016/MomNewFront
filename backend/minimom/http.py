"""Same-origin API boundary. Log operation names, never paths, cookies, query values or bodies."""

import asyncio
import json
import logging
import re
from time import monotonic
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from sqlalchemy.exc import SQLAlchemyError
from starlette.exceptions import HTTPException

from .config import API, Settings
from .errors import Problem, failure

log = logging.getLogger("minimom.http")


def site_path(request: Request) -> str:
    return re.sub(r"^/experience(?:/p/[0-9a-f]{24})?/", "/", request.url.path)


def check_request(request: Request, settings: Settings) -> None:
    headers = request.headers
    path = "/" + site_path(request).lstrip("/")
    origin = headers.get("origin")
    scheme = "https" if settings.secure else "http"
    allowed = f"{scheme}://{headers.get('host', '')}"
    # Keep this local intake out of the public origin allowlist and all browser routes.
    request.state.trial_simulator = (
        request.method == "POST"
        and request.url.path == API + "/device-observations"
        and allowed == settings.trial_simulator_origin
    )
    if len(headers.getlist("host")) != 1 or (
        allowed not in settings.allowed_origins and not request.state.trial_simulator
    ):
        raise Problem(400, "invalid_host")
    if origin is not None and (origin != allowed or len(headers.getlist("origin")) != 1):
        raise Problem(403, "invalid_origin")
    if headers.get("sec-fetch-site") == "cross-site" and path.startswith("/api/"):
        raise Problem(403, "invalid_origin")
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        if not origin:
            raise Problem(403, "origin_required")
    if len(request.scope["query_string"]) > 4096 or len(request.url.path) > 1024:
        raise Problem(414, "request_too_long")
    if request.method == "POST":
        # Limit login, typed business commands and immutable uploads independently.
        model = request.url.path.endswith("/model-originals")
        expected = "application/octet-stream" if model else "application/json"
        if headers.get("content-type", "").split(";")[0].strip().lower() != expected:
            raise Problem(415, "json_required")
        length = headers.get("content-length", "")
        limit = 512
        if path.startswith("/api/v1/account/"):
            limit = 2048
        elif path.endswith("/operations/task-previews"):
            limit = 12 * 1024
        elif path.endswith(
            ("/commands", "/device-observations", "/device-replay", "/imports/check", "/operations/page")
        ):
            limit = 128 * 1024
        elif path.endswith("/assistant/history/turn"):
            limit = 40 * 1024
        elif path.endswith(("/assistant/ask", "/assistant/service/test")):
            limit = 8192
        elif "/assistant/" in path:
            limit = 4096
        elif path.endswith("/uploads"):
            limit = 15 * 1024 * 1024
        elif model:
            limit = 64 * 1024 * 1024
        if not length.isascii() or not length.isdigit() or len(length) > 8 or int(length) > limit:
            raise Problem(413, "body_limit")


def install_http(app: FastAPI, settings: Settings, preview: bool) -> None:
    @app.exception_handler(Problem)
    async def problem(request: Request, error: Problem):
        headers = {"X-MiniMOM-Module": "pending"} if error.code == "module_not_connected" else {}
        return failure(request, error.status, error.code, **headers)

    @app.exception_handler(RequestValidationError)
    async def invalid(request: Request, _error: RequestValidationError):
        return failure(request, 422, "validation_failed")

    @app.exception_handler(HTTPException)
    async def http_error(request: Request, error: HTTPException):
        return failure(request, error.status_code, **(error.headers or {}))

    @app.middleware("http")
    async def boundary(request: Request, call_next):
        started = monotonic()
        request.state.request_id = uuid4().hex
        reason = None
        try:
            check_request(request, settings)
            transfer = request.url.path.endswith(("/model-originals", "/model-files"))
            timeout = 120 if transfer else 14 if "/preview/" in request.url.path else 7
            async with asyncio.timeout(timeout):
                response = await call_next(request)
        except Problem as error:
            response = failure(request, error.status, error.code)
        except TimeoutError:
            response = failure(request, 504, "deadline_exceeded")
        except Exception as error:
            reason = type(error).__name__
            response = failure(request, 503 if isinstance(error, SQLAlchemyError) else 500)
        response.headers.update(
            {
                "X-Request-Id": request.state.request_id,
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": "no-store",
                "Referrer-Policy": "no-referrer",
                "X-Frame-Options": "DENY",
                "Content-Security-Policy": "default-src 'self'; connect-src 'self'; object-src 'none'; "
                "img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; "
                "base-uri 'none'; form-action 'self'",
            }
        )
        if site_path(request) == API + "/me" and response.status_code in (200, 401):
            response.headers["X-MiniMOM-Session"] = "preview" if preview else "ticket"
        route = request.scope.get("route")
        log.log(
            logging.ERROR if reason else logging.INFO,
            json.dumps(
                {
                    "request": request.state.request_id,
                    "operation": getattr(route, "name", "other"),
                    "status": response.status_code,
                    "ms": round((monotonic() - started) * 1000),
                    **({"failure": reason} if reason else {}),
                }
            ),
        )
        return response
