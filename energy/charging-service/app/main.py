"""charging-service: charge settings and climate presets of the customer's vehicles."""

from __future__ import annotations

import asyncio
import contextlib
import hmac
import json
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
from .events import CHARGEABLE, CHARGING_TOPIC, KafkaPublisher, LifecycleConsumer, LifecycleHandler, Publisher, envelope
from .logs import fields, log, setup_logging
from .models import ChargeSettings, ClimatePresets, Health, PackCounts, PackDeleted, ProblemBody
from .problems import Problem, forbidden, install_handlers, internal, not_supported, vehicle_not_found
from .store import MongoStore, Store
from .tsp import TspClient, TspError

SEEDS = Path(__file__).parent / "seeds"
PROBLEM = {"model": ProblemBody, "content": {"application/problem+json": {}}}


def load_seed(name: str) -> dict:
    return json.loads((SEEDS / name).read_text())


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

    def __init__(self, store: Store, publisher: Publisher, tsp: TspClient) -> None:
        self.store = store
        self.publisher = publisher
        self.tsp = tsp

    async def owned_vehicle(self, vin: str, user_id: str, title: str) -> dict:
        owner = await self.store.get_owner(vin)
        if owner is None or owner.get("ownerUserId") != user_id:
            raise vehicle_not_found(title)
        return owner

    async def known_vehicle(self, vin: str, title: str) -> dict:
        owner = await self.store.get_owner(vin)
        if owner is None:
            raise vehicle_not_found(title)
        return owner

    async def get_charge_settings(self, owner: dict) -> dict:
        if owner.get("powertrain") not in CHARGEABLE:
            raise not_supported()
        doc = await self.store.get_charge_settings(owner["vin"])
        if doc is None:
            raise vehicle_not_found()
        return doc["value"]

    async def update_charge_settings(self, owner: dict, body: ChargeSettings, data_pack_header: str | None) -> dict:
        vin = owner["vin"]
        if owner.get("powertrain") not in CHARGEABLE:
            raise not_supported()
        doc = await self.store.get_charge_settings(vin)
        if doc is None:
            raise vehicle_not_found()
        value = body.model_dump(mode="json", exclude_none=True)
        try:
            await self.tsp.put_charge_limits(vin, value["acTargetPct"], value["dcTargetPct"])
        except TspError as exc:
            log.error("TSP did not accept the charge limits", extra=fields(vin=vin, upstreamStatus=exc.status, error=exc.detail))
            raise internal() from exc
        await self.store.put_charge_settings(vin, value)
        event = envelope(
            "ChargeSettingsChanged",
            {"vin": vin, "acTargetPct": value["acTargetPct"], "dcTargetPct": value["dcTargetPct"]},
            data_pack_header or doc.get("dataPackId"),
        )
        try:
            await self.publisher.publish(CHARGING_TOPIC, vin, event)
        except Exception as exc:
            log.error("ChargeSettingsChanged not published", extra=fields(vin=vin, error=f"{type(exc).__name__}: {exc}"))
        return value

    async def get_climate_presets(self, owner: dict) -> dict:
        doc = await self.store.get_climate_presets(owner["vin"])
        if doc is None:
            raise vehicle_not_found("Not found")
        return doc["value"]

    async def update_climate_presets(self, owner: dict, body: ClimatePresets) -> dict:
        value = body.model_dump(mode="json", exclude_none=True)
        if not await self.store.put_climate_presets(owner["vin"], value):
            raise vehicle_not_found("Not found")
        return value


def create_app(
    settings: Settings,
    store: Store | None = None,
    publisher: Publisher | None = None,
    tsp_transport: httpx.AsyncBaseTransport | None = None,
    run_consumer: bool = True,
) -> FastAPI:
    store = store or MongoStore(settings.mongo_url, settings.mongo_db)
    publisher = publisher or KafkaPublisher(settings.kafka_brokers)
    tsp = TspClient(settings.tsp_base_url, settings.tsp_api_key, settings.tsp_timeout_s, transport=tsp_transport)
    service = Service(store, publisher, tsp)
    handler = LifecycleHandler(store, load_seed("charge-settings.json"), load_seed("climate-presets.json"))
    consumer = LifecycleConsumer(settings.kafka_brokers, settings.kafka_group, handler.handle) if run_consumer else None

    @contextlib.asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        tasks = [
            asyncio.create_task(_retry_forever("schema creation", store.init_schema)),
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
            await tsp.aclose()
            await store.close()

    app = FastAPI(
        generate_unique_id_function=lambda route: route.name,
        title="charging-service internal API",
        version=__version__,
        description="Owner: Energy & Charging. Internal API of the charging-service. "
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
            await asyncio.wait_for(store.ping(), timeout=2.0)
            deps["mongo"] = "UP"
        except Exception:
            deps["mongo"] = "DOWN"
        kafka_up = publisher.ready and (consumer is None or consumer.ready)
        deps["kafka"] = "UP" if kafka_up else "DOWN"
        up = all(v == "UP" for v in deps.values())
        body = {"status": "UP" if up else "DOWN", "service": SERVICE_NAME, "version": __version__, "dependencies": deps}
        return JSONResponse(body, status_code=200 if up else 503)

    # ---- public /v1 (behind the gateway) ------------------------------------------------------
    public = APIRouter(prefix="/v1/vehicles/{vin}", tags=["public"], responses={401: PROBLEM, 404: PROBLEM})
    model_opts = {"response_model_exclude_none": True}

    @public.get("/charge-settings", response_model=ChargeSettings, **model_opts)
    async def get_charge_settings(vin: str, user_id: str = Depends(current_user_id)) -> dict:
        return await service.get_charge_settings(await service.owned_vehicle(vin, user_id, "Vehicle not found"))

    @public.put("/charge-settings", response_model=ChargeSettings, responses={400: PROBLEM, 500: PROBLEM}, **model_opts)
    async def update_charge_settings(
        vin: str,
        body: ChargeSettings,
        user_id: str = Depends(current_user_id),
        x_data_pack_id: str | None = Header(default=None),
    ) -> dict:
        owner = await service.owned_vehicle(vin, user_id, "Vehicle not found")
        return await service.update_charge_settings(owner, body, x_data_pack_id)

    @public.get("/climate-presets", response_model=ClimatePresets, **model_opts)
    async def get_climate_presets(vin: str, user_id: str = Depends(current_user_id)) -> dict:
        return await service.get_climate_presets(await service.owned_vehicle(vin, user_id, "Not found"))

    @public.put("/climate-presets", response_model=ClimatePresets, responses={400: PROBLEM}, **model_opts)
    async def update_climate_presets(vin: str, body: ClimatePresets, user_id: str = Depends(current_user_id)) -> dict:
        return await service.update_climate_presets(await service.owned_vehicle(vin, user_id, "Not found"), body)

    app.include_router(public)

    # ---- internal (environment network only) --------------------------------------------------
    internal_api = APIRouter(prefix="/internal", tags=["internal"], responses={404: PROBLEM})

    @internal_api.get("/vehicles/{vin}/charge-settings", response_model=ChargeSettings, **model_opts)
    async def internal_get_charge_settings(vin: str, x_caller: str | None = Header(default=None)) -> dict:
        """Charge settings of any enrolled vehicle. Callers send `X-Caller`."""
        return await service.get_charge_settings(await service.known_vehicle(vin, "Vehicle not found"))

    @internal_api.put(
        "/vehicles/{vin}/charge-settings", response_model=ChargeSettings, responses={400: PROBLEM, 500: PROBLEM}, **model_opts
    )
    async def internal_update_charge_settings(
        vin: str,
        body: ChargeSettings,
        x_caller: str | None = Header(default=None),
        x_actor: str | None = Header(default=None),
        x_data_pack_id: str | None = Header(default=None),
    ) -> dict:
        """Replace the charge settings and send the new limits to the TSP. An agent action also sends `X-Actor`."""
        owner = await service.known_vehicle(vin, "Vehicle not found")
        log.info("internal charge settings update", extra=fields(vin=vin, caller=x_caller, actor=x_actor))
        return await service.update_charge_settings(owner, body, x_data_pack_id)

    # ---- test data hooks (ARCHITECTURE.md section 2.2) ----------------------------------------
    async def test_data_guard(x_test_data_key: str | None = Header(default=None)) -> None:
        if not settings.test_data_enabled:
            raise Problem(404, "NOT_FOUND", "Not found", "Test data hooks are off.", "not-found")
        if not x_test_data_key or not hmac.compare_digest(x_test_data_key, settings.test_data_key):
            raise forbidden("X-Test-Data-Key is missing or wrong.")

    hooks = {"dependencies": [Depends(test_data_guard)], "responses": {403: PROBLEM, 404: PROBLEM}}

    @internal_api.get("/test-data/packs/{packId}", response_model=PackCounts, tags=["test data"], **hooks)
    async def pack_counts(packId: str) -> dict:
        """Counts of the records of a data pack: chargeSettings, climatePresets, owners."""
        return {"packId": packId, "service": SERVICE_NAME, "counts": await store.pack_counts(packId)}

    @internal_api.delete("/test-data/packs/{packId}", response_model=PackDeleted, tags=["test data"], **hooks)
    async def pack_delete(packId: str) -> dict:
        """Teardown: delete the records of a data pack. This service makes no upstream records."""
        deleted = await store.delete_pack(packId)
        log.info("data pack deleted", extra=fields(packId=packId, deleted=deleted))
        return {"packId": packId, "service": SERVICE_NAME, "deleted": deleted}

    app.include_router(internal_api)
    return app


def create_app_from_env() -> FastAPI:
    setup_logging()
    return create_app(Settings.from_env())
