"""test-data-service: data packs for tests (ARCHITECTURE.md section 6).

The gateway forwards the full path, so the API is mounted at /qe/test-data/v1/... and also at /v1/...
"""

from __future__ import annotations

import asyncio
import csv
import io
import time
import uuid
from contextlib import asynccontextmanager
from typing import Any

import httpx
from fastapi import APIRouter, Depends, FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from starlette.exceptions import HTTPException as StarletteHTTPException

from . import ids
from .config import SERVICE, VERSION, Settings
from .logs import log
from .owners import Owners
from .provisioner import FAILED, READY, STATUSES, Provisioner, iso
from .store import PostgresStore, Store
from .templates import TEMPLATES, RequestError, normalize_request

PREFIX = "/qe/test-data"
CSV_COLUMNS = ("email", "password", "pin", "userId", "vin", "powertrain", "nickname", "crmContactId", "packId")


class ProblemError(Exception):
    def __init__(self, status: int, code: str, title: str, detail: str = "", **extra: Any) -> None:
        super().__init__(title)
        self.status, self.code, self.title, self.detail, self.extra = status, code, title, detail, extra


def problem(request: Request, status: int, code: str, title: str, detail: str = "", **extra: Any) -> JSONResponse:
    body = {"type": f"https://drivelink.test/problems/{code.lower().replace('_', '-')}", "title": title,
            "status": status, "code": code, "detail": detail or title,
            "correlationId": getattr(request.state, "correlation_id", "")}
    body.update(extra)
    return JSONResponse(body, status_code=status, media_type="application/problem+json")


def pack_view(rec: dict[str, Any], settings: Settings) -> dict[str, Any]:
    """The manifest of a pack: status, ids, credentials and the consistency report."""
    manifest = rec.get("manifest") or {}
    customers = manifest.get("customers") or []
    return {
        "packId": rec["pack_id"],
        "template": rec["template"],
        "label": rec.get("label"),
        "status": rec["status"],
        "error": rec.get("error"),
        "gatewayUrl": settings.gateway_public_url,
        "createdAt": iso(rec.get("created_at")),
        "readyAt": iso(rec.get("ready_at")),
        "expiresAt": iso(rec.get("expires_at")),
        "request": rec.get("request"),
        "counts": {"customers": len(customers), "vehicles": sum(len(c.get("vehicles") or []) for c in customers)},
        "customers": customers,
        "consistency": manifest.get("consistency"),
        "teardown": rec.get("teardown"),
    }


def summary_view(rec: dict[str, Any]) -> dict[str, Any]:
    customers = (rec.get("manifest") or {}).get("customers") or []
    return {"packId": rec["pack_id"], "template": rec["template"], "label": rec.get("label"),
            "status": rec["status"], "createdAt": iso(rec.get("created_at")),
            "expiresAt": iso(rec.get("expires_at")), "customers": len(customers),
            "vehicles": sum(len(c.get("vehicles") or []) for c in customers), "error": rec.get("error")}


def export_csv(rec: dict[str, Any]) -> str:
    """One row per vehicle. A customer without vehicles (agent) gets one row with empty vehicle columns."""
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(CSV_COLUMNS)
    for c in (rec.get("manifest") or {}).get("customers") or []:
        base = {"email": c["email"], "password": c["password"], "pin": c.get("pin") or "",
                "userId": c.get("userId") or "", "crmContactId": c.get("crmContactId") or "",
                "packId": rec["pack_id"]}
        for v in c.get("vehicles") or [{"vin": "", "powertrain": "", "nickname": ""}]:
            row = {**base, "vin": v["vin"], "powertrain": v["powertrain"], "nickname": v["nickname"]}
            writer.writerow([row[k] for k in CSV_COLUMNS])
    return out.getvalue()


def create_app(settings: Settings | None = None, store: Store | None = None,
               transport: httpx.AsyncBaseTransport | None = None, background: bool = True) -> FastAPI:
    settings = settings or Settings.from_env()
    store = store or PostgresStore(settings.database_url)

    async def start_store() -> None:
        delay = 1.0
        while True:
            try:
                await store.start()
                app.state.db_ready = True
                log("INFO", msg="postgres connected, migrations applied")
                return
            except Exception as exc:  # noqa: BLE001 - do not crash; retry
                log("WARN", msg="postgres not ready, will retry", error=repr(exc), retryInS=delay)
                await asyncio.sleep(delay)
                delay = min(delay * 2, 30)

    async def startup_work() -> None:
        await start_store()
        prov: Provisioner = app.state.provisioner
        try:
            await prov.recover_on_start()
        except Exception as exc:  # noqa: BLE001
            log("WARN", msg="recovery of cut-off packs failed", error=repr(exc))
        if settings.baseline_enabled:
            await prov.baseline_loop()

    async def expiry_loop() -> None:
        while True:
            await asyncio.sleep(settings.expiry_interval_s)
            if not app.state.db_ready:
                continue
            try:
                n = await app.state.provisioner.expire_due()
                if n:
                    log("INFO", msg="packs expired", count=n)
            except Exception as exc:  # noqa: BLE001
                log("WARN", msg="expiry run failed", error=repr(exc))

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        owners = Owners(settings, transport)
        app.state.provisioner = Provisioner(settings, store, owners)
        tasks = []
        if background:
            tasks = [asyncio.create_task(startup_work(), name="startup"),
                     asyncio.create_task(expiry_loop(), name="expiry")]
        else:
            await store.start()
            app.state.db_ready = True
        try:
            yield
        finally:
            for t in tasks:
                t.cancel()
            for t in list(app.state.provisioner.tasks.values()):
                t.cancel()
            await asyncio.gather(*tasks, *app.state.provisioner.tasks.values(), return_exceptions=True)
            await owners.close()
            await store.close()

    app = FastAPI(title=SERVICE, version=VERSION, lifespan=lifespan, docs_url=None, redoc_url=None,
                  openapi_url=None)
    app.state.settings = settings
    app.state.store = store
    app.state.db_ready = False
    app.state.background = set()

    @app.middleware("http")
    async def envelope(request: Request, call_next):
        started = time.perf_counter()
        cid = request.headers.get("x-correlation-id") or f"tdm-{uuid.uuid4()}"
        request.state.correlation_id = cid
        try:
            response = await call_next(request)
        except Exception as exc:  # noqa: BLE001
            log("ERROR", correlationId=cid, msg="unhandled error", error=repr(exc))
            response = problem(request, 500, "INTERNAL", "Internal error")
        response.headers["X-Correlation-Id"] = cid
        if request.url.path not in ("/healthz", f"{PREFIX}/healthz"):
            log("INFO", correlationId=cid, method=request.method, path=request.url.path,
                status=response.status_code, ms=round((time.perf_counter() - started) * 1000, 1))
        return response

    @app.exception_handler(ProblemError)
    async def on_problem(request: Request, exc: ProblemError):
        return problem(request, exc.status, exc.code, exc.title, exc.detail, **exc.extra)

    @app.exception_handler(StarletteHTTPException)
    async def on_http(request: Request, exc: StarletteHTTPException):
        if exc.status_code == 404:
            return problem(request, 404, "NOT_FOUND", "Not found", f"No route for {request.method} {request.url.path}")
        if exc.status_code == 405:
            return problem(request, 405, "METHOD_NOT_ALLOWED", "Method not allowed")
        return problem(request, exc.status_code, "ERROR", str(exc.detail))

    @app.exception_handler(RequestValidationError)
    async def on_validation(request: Request, exc: RequestValidationError):
        return problem(request, 400, "INVALID_REQUEST", "Invalid request", str(exc.errors())[:500])

    async def healthz():
        up = await store.ping()
        body = {"status": "UP" if up else "DOWN", "service": SERVICE, "version": VERSION,
                "dependencies": {"postgres": "UP" if up else "DOWN"}}
        return JSONResponse(body, status_code=200 if up else 503)

    app.add_api_route("/healthz", healthz, methods=["GET"])
    app.add_api_route(f"{PREFIX}/healthz", healthz, methods=["GET"])

    # --- the API ------------------------------------------------------------

    def guard(request: Request) -> None:
        if not settings.test_data_enabled:
            raise ProblemError(403, "TEST_DATA_DISABLED", "Test data is off", "TEST_DATA_ENABLED is not true")
        if request.headers.get("x-test-data-key") != settings.test_data_key:
            raise ProblemError(403, "FORBIDDEN", "Missing or wrong X-Test-Data-Key")
        if not app.state.db_ready:
            raise ProblemError(503, "UNAVAILABLE", "Postgres is not ready", "Retry in a few seconds")

    router = APIRouter(dependencies=[Depends(guard)])

    def prov() -> Provisioner:
        return app.state.provisioner

    async def load(pack_id: str) -> dict[str, Any]:
        rec = await store.get(pack_id) if ids.is_pack_id(pack_id) else None
        if rec is None:
            raise ProblemError(404, "NOT_FOUND", "Unknown data pack", f"No data pack {pack_id}", packId=pack_id)
        return rec

    def location(pack_id: str) -> str:
        return f"{PREFIX}/v1/packs/{pack_id}"

    @router.get("/templates")
    async def templates():
        return [t.describe() for t in TEMPLATES.values()]

    @router.post("/packs")
    async def create_pack(request: Request, wait: bool = Query(False)):
        try:
            body = await request.json()
        except ValueError:
            raise ProblemError(400, "INVALID_REQUEST", "Body is not JSON")
        try:
            req = normalize_request(body, settings.max_customers)
        except RequestError as exc:
            raise ProblemError(400, "INVALID_REQUEST", "Invalid data pack request", str(exc))
        rec = await prov().create(req, request.state.correlation_id)
        pack_id = rec["pack_id"]
        headers = {"Location": location(pack_id)}
        if not wait:
            return JSONResponse({"packId": pack_id, "status": rec["status"]}, status_code=202, headers=headers)
        if not await prov().wait(pack_id, settings.wait_timeout_s):
            raise ProblemError(504, "TIMEOUT", "The data pack is not READY yet",
                               f"Still PROVISIONING after {settings.wait_timeout_s:.0f} s. Poll {location(pack_id)}.",
                               packId=pack_id)
        rec = await load(pack_id)
        if rec["status"] != READY:
            raise ProblemError(502, "PACK_FAILED", "The data pack failed", rec.get("error") or rec["status"],
                               packId=pack_id, packStatus=rec["status"])
        return JSONResponse(pack_view(rec, settings), status_code=201, headers=headers)

    @router.get("/packs")
    async def list_packs(status: str | None = Query(None), limit: int = Query(100, ge=1, le=1000)):
        if status is not None and status.upper() not in STATUSES:
            raise ProblemError(400, "INVALID_REQUEST", "Unknown status", f"status must be one of {', '.join(STATUSES)}")
        rows = await store.list(status.upper() if status else None, limit)
        return [summary_view(r) for r in rows]

    @router.get("/packs/{pack_id}")
    async def get_pack(pack_id: str):
        return pack_view(await load(pack_id), settings)

    @router.get("/packs/{pack_id}/consistency")
    async def get_consistency(pack_id: str, request: Request):
        rec = await load(pack_id)
        expected = (rec.get("manifest") or {}).get("expected")
        if not expected:
            raise ProblemError(409, "NO_EXPECTATION", "The pack has no expected counts")
        report = await prov().consistency(pack_id, expected, request.state.correlation_id)
        report["status"] = rec["status"]
        return report

    @router.get("/packs/{pack_id}/export.csv")
    async def get_csv(pack_id: str):
        rec = await load(pack_id)
        if rec["status"] != READY:
            raise ProblemError(409, "PACK_NOT_READY", "The data pack is not READY", f"Status is {rec['status']}",
                               packId=pack_id)
        return Response(export_csv(rec), media_type="text/csv; charset=utf-8",
                        headers={"Content-Disposition": f'attachment; filename="{pack_id}.csv"'})

    @router.delete("/packs/{pack_id}")
    async def delete_pack(pack_id: str, request: Request, force: bool = Query(False)):
        rec = await load(pack_id)
        if pack_id == ids.BASELINE_PACK_ID and not force:
            raise ProblemError(409, "BASELINE_PROTECTED", "The baseline pack is protected",
                               "Use POST /qe/test-data/v1/baseline to make it again, or DELETE with ?force=true.")
        result = await prov().delete(pack_id, request.state.correlation_id)
        rec = await load(pack_id)
        status_code = 200 if result["ok"] else 502
        return JSONResponse({"packId": pack_id, "status": rec["status"], "teardown": result}, status_code=status_code)

    @router.post("/baseline")
    async def make_baseline(request: Request):
        try:
            # shield: a slow answer must not cancel the provisioning half way.
            task = asyncio.ensure_future(prov().make_baseline(request.state.correlation_id))
            app.state.background.add(task)
            task.add_done_callback(app.state.background.discard)
            rec = await asyncio.wait_for(asyncio.shield(task), settings.wait_timeout_s)
        except asyncio.TimeoutError:
            raise ProblemError(504, "TIMEOUT", "The baseline pack is not READY yet",
                               f"Poll {location(ids.BASELINE_PACK_ID)}.", packId=ids.BASELINE_PACK_ID)
        if rec["status"] == FAILED:
            raise ProblemError(502, "PACK_FAILED", "The baseline pack failed", rec.get("error") or "",
                               packId=ids.BASELINE_PACK_ID)
        return JSONResponse(pack_view(rec, settings), status_code=201, headers={"Location": location("baseline")})

    app.include_router(router, prefix=f"{PREFIX}/v1")
    app.include_router(router, prefix="/v1")
    return app


app = create_app()
