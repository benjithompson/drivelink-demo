"""RFC 9457 problem responses in the shape of the public contract (`Problem`)."""

from __future__ import annotations

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from .context import correlation_id

PROBLEM_BASE = "https://drivelink.test/problems/"
PROBLEM_MEDIA_TYPE = "application/problem+json"
TARGET_FIELDS = ("acTargetPct", "dcTargetPct")


class Problem(Exception):
    def __init__(self, status: int, code: str, title: str, detail: str, slug: str) -> None:
        super().__init__(detail)
        self.status = status
        self.code = code
        self.title = title
        self.detail = detail
        self.slug = slug

    def body(self) -> dict[str, object]:
        return {
            "type": PROBLEM_BASE + self.slug,
            "title": self.title,
            "status": self.status,
            "detail": self.detail,
            "code": self.code,
            "correlationId": correlation_id.get(),
        }

    def response(self) -> JSONResponse:
        return JSONResponse(self.body(), status_code=self.status, media_type=PROBLEM_MEDIA_TYPE)


def vehicle_not_found(title: str = "Vehicle not found") -> Problem:
    return Problem(404, "NOT_FOUND", title, "No vehicle with this VIN on the account.", "not-found")


def not_supported() -> Problem:
    return Problem(404, "NOT_FOUND", "Not supported", "This vehicle does not support charging.", "not-supported")


def invalid_request(detail: str) -> Problem:
    return Problem(400, "INVALID_REQUEST", "Invalid request", detail, "invalid-request")


def token_expired(detail: str = "The access token has expired.") -> Problem:
    return Problem(401, "TOKEN_EXPIRED", "Session expired", detail, "token-expired")


def forbidden(detail: str) -> Problem:
    return Problem(403, "FORBIDDEN", "Forbidden", detail, "forbidden")


def internal(detail: str = "The service could not complete the request.") -> Problem:
    return Problem(500, "INTERNAL", "Something went wrong", detail, "internal")


def _field_path(loc: tuple[object, ...]) -> str:
    path = ""
    for part in loc:
        if part == "body" and not path:
            continue
        if isinstance(part, int):
            path += f"[{part}]"
        else:
            path += ("." if path else "") + str(part)
    return path


def validation_detail(errors: list[dict]) -> str:
    """One readable sentence for the first validation error."""
    if not errors:
        return "The request is not valid."
    err = errors[0]
    loc = tuple(err.get("loc", ()))
    if err.get("type") == "json_invalid":
        return "The request body is not valid JSON."
    if loc and loc[-1] in TARGET_FIELDS:
        return f"{loc[-1]} must be a multiple of 10 between 50 and 100."
    path = _field_path(loc)
    if not path:
        return "The request body is required." if err.get("type") == "missing" else f"{err.get('msg')}."
    return f"{path}: {err.get('msg')}."


def install_handlers(app: FastAPI) -> None:
    @app.exception_handler(Problem)
    async def _problem(_: Request, exc: Problem) -> JSONResponse:
        return exc.response()

    @app.exception_handler(RequestValidationError)
    async def _invalid(_: Request, exc: RequestValidationError) -> JSONResponse:
        return invalid_request(validation_detail(list(exc.errors()))).response()

    @app.exception_handler(StarletteHTTPException)
    async def _http(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        if exc.status_code == 404:
            return Problem(404, "NOT_FOUND", "Not found", "No resource at this path.", "not-found").response()
        if exc.status_code == 405:
            return Problem(405, "INVALID_REQUEST", "Method not allowed", "This method is not allowed on this path.", "invalid-request").response()
        return Problem(exc.status_code, "INTERNAL", "Request failed", str(exc.detail), "internal").response()
