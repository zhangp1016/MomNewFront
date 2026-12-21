import hashlib
import hmac
import json
from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, SecretStr

from ..config import API
from ..contracts import contracts
from ..errors import Problem
from .service import Actor, current, end_session, new_session, redeem


class SignIn(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)
    ticket: SecretStr | None = None


async def session_identity(request: Request) -> Actor:
    state = request.app.state
    token = request.cookies.get(state.settings.cookie, "")
    async with state.database.sessions() as session:
        actor = await current(session, token, business_date=state.sample_date)
    # The browser can discard superseded snapshots without learning the file ACL.
    identity = actor.public()
    # A renamed area refreshes its display label with the workspace revision.
    # Scope itself is bound to stable IDs and the current set of permissions.
    identity["workshop"].pop("name")
    material = json.dumps(
        [
            identity,
            sorted(actor.files),
            actor.area_id,
            actor.roles,
            actor.factory_wide,
            actor.area_full,
            [
                (p.area_id, p.roles, p.area_full, sorted(p.grants), sorted(p.stations), sorted(p.files))
                for p in actor.parts
            ],
        ],
        sort_keys=True,
    ).encode()
    revision = hmac.new(token.encode(), material, hashlib.sha256).hexdigest()
    request.state.scope_revision = revision
    expected = request.headers.get("X-MiniMOM-Scope")
    if expected is not None and expected != revision:
        raise Problem(403, "scope_changed")
    return actor


# Display terminals may identify themselves and read the wallboard only.
# New business endpoints inherit this boundary, including endpoints without a module grant.
async def authenticated(request: Request) -> Actor:
    actor = await session_identity(request)
    if actor.display_only:
        raise Problem(403, "access_denied")
    return actor


SessionIdentity = Annotated[Actor, Depends(session_identity)]
Principal = Annotated[Actor, Depends(authenticated)]
router = APIRouter(prefix=API, tags=["identity"])


@router.post("/session", status_code=204)
async def sign_in(request: Request, data: SignIn) -> Response:
    state = request.app.state
    settings = state.settings
    code = data.ticket.get_secret_value() if data.ticket is not None else None
    if request.query_params or (state.preview and code is not None) or (not state.preview and not code):
        raise Problem(422, "login_method")
    request_id = request.state.request_id
    async with state.database.transaction() as session:
        member_id = state.sample_member if state.preview else await redeem(session, code)
        token, ttl = await new_session(session, member_id, settings, request_id)
        previous = request.cookies.get(settings.cookie)
        if token and previous:
            await end_session(session, previous, request_id)
    if not token:
        raise Problem(401, "ticket_rejected")
    return session_cookie(settings, token, ttl)


def session_cookie(settings, token: str, ttl: int) -> Response:
    result = Response(status_code=204)
    result.set_cookie(
        settings.cookie,
        token,
        httponly=True,
        secure=settings.secure,
        samesite="strict",
        max_age=ttl,
        path=settings.cookie_path,
    )
    return result


@router.delete("/session", status_code=204)
async def sign_out(request: Request) -> Response:
    state = request.app.state
    settings = state.settings
    async with state.database.transaction() as session:
        await end_session(session, request.cookies.get(settings.cookie, ""), request.state.request_id)
    return clear_cookie(settings)


def clear_cookie(settings) -> Response:
    result = Response(status_code=204)
    result.delete_cookie(
        settings.cookie,
        path=settings.cookie_path,
        httponly=True,
        secure=settings.secure,
        samesite="strict",
    )
    return result


@router.get("/me", operation_id="readMe")
async def read_me(request: Request, actor: SessionIdentity) -> dict:
    if request.query_params:
        raise Problem(422, "invalid_query")
    data = {**actor.public(), "scopeRevision": request.state.scope_revision}
    contracts().validate("readMe", data)
    return data
