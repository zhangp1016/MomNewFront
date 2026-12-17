"""Public problem codes. All other exception text stays outside the response."""

from http import HTTPStatus

from fastapi import Request
from fastapi.responses import JSONResponse


class Problem(Exception):
    def __init__(self, status: int, code: str):
        super().__init__(code)
        self.status = status
        self.code = code


def failure(request: Request, status: int, code: str | None = None, **headers: str) -> JSONResponse:
    try:
        default = HTTPStatus(status).name.lower()
    except ValueError:
        default = "error"
    return JSONResponse(
        {"error": {"code": code or default, "requestId": request.state.request_id}},
        status_code=status,
        headers=headers,
    )
