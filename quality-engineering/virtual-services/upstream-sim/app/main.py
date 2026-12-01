"""upstream-sim: the local stand-in for the TSP, CRM and DMS upstreams, and for battery-insights-service
(an internal service that is in development).

Contract: ARCHITECTURE.md section 7 and vehicle-data/contracts/battery-insights/openapi.yaml. State is in memory and per process.
"""

from __future__ import annotations

import asyncio
import random
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import battery_insights, crm, dms, tsp
from .common import SERVICE, VERSION, Settings, log, problem, scenario
from .state import SimState


def _auth_ok(request: Request, settings: Settings) -> bool:
    path = request.url.path
    if path.startswith("/tsp/") and settings.tsp_api_key:
        return request.headers.get("x-tsp-api-key") == settings.tsp_api_key
    if path.startswith("/crm/") and settings.crm_api_token:
        return request.headers.get("authorization") == f"Bearer {settings.crm_api_token}"
    return True


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    app = FastAPI(title="upstream-sim", version=VERSION, docs_url=None, redoc_url=None)
    app.state.sim = SimState()
    app.state.settings = settings

    @app.middleware("http")
    async def envelope(request: Request, call_next):
        started = time.perf_counter()
        cid = request.headers.get("x-correlation-id") or f"sim-{uuid.uuid4()}"
        request.state.correlation_id = cid
        path = request.url.path
        upstream = path.split("/", 2)[1] if path.count("/") >= 2 else ""
        scn = scenario(request)
        response = None
        if upstream in ("tsp", "crm", "dms"):
            delay_ms = settings.latency_ms
            if upstream == "tsp" and scn == "slow-vehicle":
                delay_ms += random.randint(settings.slow_min_ms, max(settings.slow_min_ms, settings.slow_max_ms))
            if delay_ms > 0:
                await asyncio.sleep(delay_ms / 1000)
            if not _auth_ok(request, settings):
                response = problem(request, 401, "UNAUTHORIZED", "Missing or wrong upstream credential")
            elif upstream == "tsp" and scn == "server-error":
                response = problem(request, 500, "INTERNAL", "TSP internal error", "Scenario server-error")
            elif upstream == "crm" and scn == "crm-unavailable":
                response = problem(request, 503, "UNAVAILABLE", "CRM is unavailable", "Scenario crm-unavailable")
        if response is None:
            try:
                response = await call_next(request)
            except Exception as exc:  # noqa: BLE001 - one problem body for every crash
                log("ERROR", correlationId=cid, msg="unhandled error", error=repr(exc))
                response = problem(request, 500, "INTERNAL", "Internal error")
        response.headers["X-Correlation-Id"] = cid
        log(
            "INFO",
            correlationId=cid,
            method=request.method,
            path=path,
            status=response.status_code,
            ms=round((time.perf_counter() - started) * 1000, 1),
            scenario=scn or None,
        )
        return response

    @app.exception_handler(StarletteHTTPException)
    async def http_error(request: Request, exc: StarletteHTTPException):
        if exc.status_code == 404:
            return problem(request, 404, "NOT_FOUND", "Not found", f"No route for {request.method} {request.url.path}")
        if exc.status_code == 405:
            return problem(request, 405, "METHOD_NOT_ALLOWED", "Method not allowed")
        return problem(request, exc.status_code, "ERROR", str(exc.detail))

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, exc: RequestValidationError):
        return problem(request, 400, "INVALID_REQUEST", "Invalid request", str(exc.errors()))

    @app.get("/healthz")
    async def healthz():
        return {"status": "UP", "service": SERVICE, "version": VERSION, "dependencies": {}}

    @app.get("/__sim/state")
    async def dump(request: Request):
        return request.app.state.sim.dump()

    @app.post("/__sim/reset")
    async def reset(request: Request):
        request.app.state.sim.reset()
        return JSONResponse({"status": "RESET"})

    app.include_router(tsp.router)
    app.include_router(crm.router)
    app.include_router(dms.router)
    app.include_router(battery_insights.router)
    return app


app = create_app()
