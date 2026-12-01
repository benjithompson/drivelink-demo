"""aftersales-service: maintenance records and service requests (bookings at the dealer DMS)."""

from __future__ import annotations

import asyncio
import contextlib
import datetime as dt
import hmac
import json
import secrets
import time
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from pathlib import Path

import httpx
from fastapi import APIRouter, Depends, FastAPI, Header, Request
from fastapi.responses import JSONResponse

from . import SERVICE_NAME, __version__
from .auth import current_user_id
from .config import Settings
from .context import correlation_id, scenario
from .dms import DmsClient, DmsError, DmsFault
from .events import SERVICE_REQUEST_TOPIC, KafkaPublisher, LifecycleConsumer, LifecycleHandler, Publisher, envelope
from .logs import fields, log, setup_logging
from .models import (
    Health,
    Maintenance,
    PackCounts,
    PackDeleted,
    ProblemBody,
    ServiceCenter,
    ServiceRequest,
    ServiceRequestCreate,
    ServiceRequestRecord,
)
from .problems import Problem, forbidden, install_handlers, internal, invalid_request, upstream_unavailable, vehicle_not_found
from .store import PostgresStore, Store

SEEDS = Path(__file__).parent / "seeds"
PROBLEM = {"model": ProblemBody, "content": {"application/problem+json": {}}}


def load_plan(name: str, dealer_code: str) -> dict:
    """Maintenance plan from a contract example: the body without odometerMi and without the dealer details."""
    plan = json.loads((SEEDS / name).read_text())
    plan.pop("odometerMi", None)
    center = plan.pop("preferredServiceCenter", {}) or {}
    plan["preferredServiceCenter"] = {"id": dealer_code} | {k: center[k] for k in ("distanceMi", "openNow") if k in center}
    return plan


async def _retry_forever(name: str, fn: Callable[[], Awaitable[None]], delay_s: float = 3.0) -> None:
    while True:
        try:
            await fn()
            log.info(f"{name} done")
            return
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            log.warning(f"{name} failed; retrying", extra=fields(error=f"{type(exc).__name__}: {exc}"))
            await asyncio.sleep(delay_s)


class Service:
    """Use cases behind the public and the internal routes."""

    def __init__(self, store: Store, publisher: Publisher, dms: DmsClient, settings: Settings) -> None:
        self.store = store
        self.publisher = publisher
        self.dms = dms
        self.settings = settings

    async def owned_vehicle(self, vin: str, user_id: str) -> dict:
        owner = await self.store.get_owner(vin)
        if owner is None or owner.get("ownerUserId") != user_id:
            raise vehicle_not_found()
        return owner

    async def known_vehicle(self, vin: str) -> dict:
        owner = await self.store.get_owner(vin)
        if owner is None:
            raise vehicle_not_found()
        return owner

    async def maintenance(self, owner: dict) -> dict:
        record = await self.store.get_maintenance(owner["vin"])
        if record is None:
            raise vehicle_not_found()
        plan = record["plan"]
        center = plan.get("preferredServiceCenter") or {}
        body = {"odometerMi": record["odometerMi"]} | {k: v for k, v in plan.items() if k != "preferredServiceCenter"}
        if center.get("id"):
            try:
                dealer = await self.dms.get_dealer(center["id"])
                body["preferredServiceCenter"] = dealer | {k: v for k, v in center.items() if k != "id"}
            except (DmsError, DmsFault) as exc:
                log.warning("dealer not available; maintenance without preferredServiceCenter", extra=fields(error=str(exc)))
        return body

    async def service_centers(self) -> list[dict]:
        centers: list[dict] = []
        for code in self.settings.dms_dealer_codes:
            try:
                centers.append(await self.dms.get_dealer(code))
            except (DmsError, DmsFault) as exc:
                log.warning("dealer not available", extra=fields(dealerCode=code, error=str(exc)))
        if not centers and self.settings.dms_dealer_codes:
            raise upstream_unavailable("The DMS did not return any dealer.")
        return centers

    async def _dealer_name(self, code: str) -> str:
        try:
            return (await self.dms.get_dealer(code))["name"]
        except (DmsError, DmsFault):
            return code

    async def _concern(self, vin: str, body: ServiceRequestCreate) -> str:
        names: dict[str, str] = {}
        if body.itemIds:
            record = await self.store.get_maintenance(vin)
            names = {i["id"]: i["name"] for i in (record or {}).get("plan", {}).get("items", [])}
        parts = [names.get(i, i) for i in body.itemIds or []]
        if body.notes:
            parts.append(body.notes)
        return "; ".join(parts) or "General service"

    async def create_service_request(
        self, owner: dict, body: ServiceRequestCreate, channel: str, actor: str | None, data_pack_header: str | None
    ) -> dict:
        vin = owner["vin"]
        request_id = f"srq-{secrets.token_hex(6)}"
        await self.store.insert_service_request(
            {
                "requestId": request_id,
                "vin": vin,
                "ownerUserId": owner["ownerUserId"],
                "status": "REQUESTED",
                "serviceCenterId": body.serviceCenterId,
                "preferredDate": body.preferredDate,
                "itemIds": body.itemIds or [],
                "notes": body.notes,
                "channel": channel,
                "actor": actor,
                "dataPackId": data_pack_header or owner.get("dataPackId"),
                "createdAt": dt.datetime.now(dt.UTC),
            }
        )
        appointment_id: str | None = None
        fault: str | None = None
        try:
            booking = await self.dms.book_appointment(
                vin, body.serviceCenterId, body.preferredDate, await self._concern(vin, body), owner["ownerUserId"]
            )
        except DmsFault as exc:
            status, fault = "DECLINED", f"{exc.faultcode}: {exc.faultstring}"
            date, dealer_name = body.preferredDate, await self._dealer_name(body.serviceCenterId)
        except DmsError as exc:
            log.error("DMS booking failed; request stays REQUESTED", extra=fields(requestId=request_id, error=str(exc)))
            raise internal() from exc
        else:
            status, appointment_id = "CONFIRMED", booking["appointmentId"]
            date = booking["scheduledDate"]
            dealer_name = booking["dealerName"] or await self._dealer_name(body.serviceCenterId)
        await self.store.finish_service_request(request_id, status, appointment_id, date if status == "CONFIRMED" else None, dealer_name, fault)
        log.info("service request finished", extra=fields(requestId=request_id, vin=vin, status=status, channel=channel, dmsFault=fault))

        data = {"requestId": request_id, "vin": vin, "ownerUserId": owner["ownerUserId"]}
        if appointment_id:
            data["dmsAppointmentId"] = appointment_id
        data |= {"date": date.isoformat(), "dealerName": dealer_name}
        event_type = "ServiceRequestConfirmed" if status == "CONFIRMED" else "ServiceRequestDeclined"
        try:
            await self.publisher.publish(SERVICE_REQUEST_TOPIC, vin, envelope(event_type, data, data_pack_header or owner.get("dataPackId")))
        except Exception as exc:
            log.error(f"{event_type} not published", extra=fields(requestId=request_id, error=f"{type(exc).__name__}: {exc}"))
        return {"requestId": request_id, "status": status}


def create_app(
    settings: Settings,
    store: Store | None = None,
    publisher: Publisher | None = None,
    dms_transport: httpx.AsyncBaseTransport | None = None,
    run_consumer: bool = True,
) -> FastAPI:
    store = store or PostgresStore(settings.database_url)
    publisher = publisher or KafkaPublisher(settings.kafka_brokers)
    dms = DmsClient(settings.dms_base_url, settings.dms_timeout_s, settings.dealer_cache_ttl_s, transport=dms_transport)
    service = Service(store, publisher, dms, settings)
    plans = {
        "EV": load_plan("maintenance-ev.json", settings.preferred_dealer_code),
        "ICE": load_plan("maintenance-ice.json", settings.preferred_dealer_code),
    }
    handler = LifecycleHandler(store, plans)
    consumer = LifecycleConsumer(settings.kafka_brokers, settings.kafka_group, handler.handle) if run_consumer else None

    @contextlib.asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        tasks = [
            asyncio.create_task(_retry_forever("schema migration", store.init_schema)),
            asyncio.create_task(publisher.start()),
        ]
        if consumer is not None:
            tasks.append(asyncio.create_task(consumer.run()))
        log.info("service started", extra=fields(version=__version__))
        try:
            yield
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            await publisher.stop()
            await dms.aclose()
            await store.close()

    app = FastAPI(
        generate_unique_id_function=lambda route: route.name,
        title="aftersales-service internal API",
        version=__version__,
        description="Owner: Aftersales. Internal API of the aftersales-service. "
        "The public `/v1` operations are in the mobile API contract.",
        lifespan=lifespan,
    )
    app.state.settings = settings
    app.state.store = store
    app.state.publisher = publisher
    app.state.service = service
    app.state.lifecycle = handler
    app.state.consumer = consumer
    install_handlers(app)

    @app.middleware("http")
    async def request_context(request: Request, call_next):
        cid = request.headers.get("x-correlation-id") or str(uuid.uuid4())
        cid_token = correlation_id.set(cid)
        scn_token = scenario.set(request.headers.get("x-scenario"))
        start = time.perf_counter()
        try:
            try:
                response = await call_next(request)
            except Exception:
                log.exception("unhandled error")
                response = internal().response()
            response.headers["X-Correlation-Id"] = cid
            ms = round((time.perf_counter() - start) * 1000, 1)
            extra = {"method": request.method, "path": request.url.path, "status": response.status_code, "ms": ms}
            if request.headers.get("x-caller"):
                extra["caller"] = request.headers["x-caller"]
            log.info("request", extra=fields(**extra))
            return response
        finally:
            scenario.reset(scn_token)
            correlation_id.reset(cid_token)

    # ---- health -------------------------------------------------------------------------------
    @app.get("/healthz", response_model=Health, tags=["system"], responses={503: {"model": Health}})
    async def healthz() -> JSONResponse:
        deps: dict[str, str] = {}
        try:
            await asyncio.wait_for(store.ping(), timeout=3.0)
            deps["postgres"] = "UP"
        except Exception:
            deps["postgres"] = "DOWN"
        kafka_up = publisher.ready and (consumer is None or consumer.ready)
        deps["kafka"] = "UP" if kafka_up else "DOWN"
        up = all(v == "UP" for v in deps.values())
        body = {"status": "UP" if up else "DOWN", "service": SERVICE_NAME, "version": __version__, "dependencies": deps}
        return JSONResponse(body, status_code=200 if up else 503)

    # ---- public /v1 (behind the gateway) ------------------------------------------------------
    public = APIRouter(prefix="/v1/vehicles/{vin}", tags=["public"], responses={401: PROBLEM, 404: PROBLEM})

    @public.get("/maintenance", response_model=Maintenance, response_model_exclude_none=True)
    async def get_maintenance(vin: str, user_id: str = Depends(current_user_id)) -> dict:
        return await service.maintenance(await service.owned_vehicle(vin, user_id))

    @public.post("/service-requests", response_model=ServiceRequest, status_code=201, responses={400: PROBLEM, 500: PROBLEM})
    async def create_service_request(
        vin: str,
        body: ServiceRequestCreate,
        user_id: str = Depends(current_user_id),
        x_data_pack_id: str | None = Header(default=None),
    ) -> dict:
        owner = await service.owned_vehicle(vin, user_id)
        return await service.create_service_request(owner, body, "APP", user_id, x_data_pack_id)

    app.include_router(public)

    # ---- internal (environment network only) --------------------------------------------------
    internal_api = APIRouter(prefix="/internal", tags=["internal"])

    @internal_api.get("/vehicles/{vin}/service-requests", response_model=list[ServiceRequestRecord], responses={404: PROBLEM})
    async def list_service_requests(vin: str, x_caller: str | None = Header(default=None)) -> list[dict]:
        """Service requests of an enrolled vehicle, newest first. Callers send `X-Caller`."""
        await service.known_vehicle(vin)
        return await store.list_service_requests(vin)

    @internal_api.post(
        "/vehicles/{vin}/service-requests",
        response_model=ServiceRequest,
        status_code=201,
        responses={400: PROBLEM, 404: PROBLEM, 500: PROBLEM},
    )
    async def internal_create_service_request(
        vin: str,
        body: ServiceRequestCreate,
        x_actor: str | None = Header(default=None),
        x_caller: str | None = Header(default=None),
        x_data_pack_id: str | None = Header(default=None),
    ) -> dict:
        """Agent booking from the Care Console. `X-Actor` (the agent userId) is required. `channel` is `CARE`."""
        if not x_actor:
            raise invalid_request("The X-Actor header is required.")
        owner = await service.known_vehicle(vin)
        return await service.create_service_request(owner, body, "CARE", x_actor, x_data_pack_id)

    @internal_api.get("/service-centers", response_model=list[ServiceCenter], response_model_exclude_none=True, responses={502: PROBLEM})
    async def service_centers(x_caller: str | None = Header(default=None)) -> list[dict]:
        """The dealers, from DMS `GetDealer` (cached)."""
        return await service.service_centers()

    # ---- test data hooks (ARCHITECTURE.md section 2.2) ----------------------------------------
    async def test_data_guard(x_test_data_key: str | None = Header(default=None)) -> None:
        if not settings.test_data_enabled:
            raise Problem(404, "NOT_FOUND", "Not found", "Test data hooks are off.", "not-found")
        if not x_test_data_key or not hmac.compare_digest(x_test_data_key, settings.test_data_key):
            raise forbidden("X-Test-Data-Key is missing or wrong.")

    hooks = {"dependencies": [Depends(test_data_guard)], "responses": {403: PROBLEM, 404: PROBLEM}}

    @internal_api.get("/test-data/packs/{packId}", response_model=PackCounts, tags=["test data"], **hooks)
    async def pack_counts(packId: str) -> dict:
        """Counts of the records of a data pack: maintenance, serviceRequests, owners."""
        return {"packId": packId, "service": SERVICE_NAME, "counts": await store.pack_counts(packId)}

    @internal_api.delete("/test-data/packs/{packId}", response_model=PackDeleted, tags=["test data"], **hooks)
    async def pack_delete(packId: str) -> dict:
        """Teardown: delete the records of a data pack. The DMS contract has no cancel operation, so DMS appointments stay."""
        deleted = await store.delete_pack(packId)
        log.info("data pack deleted", extra=fields(packId=packId, deleted=deleted))
        return {"packId": packId, "service": SERVICE_NAME, "deleted": deleted}

    app.include_router(internal_api)
    return app


def create_app_from_env() -> FastAPI:
    setup_logging()
    return create_app(Settings.from_env())
