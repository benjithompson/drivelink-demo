"""Fake owner services for component tests and local runs.

They implement only what test-data-service calls (ARCHITECTURE.md sections 2.2 and 4).
charging and aftersales get their records `event_delay_s` after the vehicle enrollment,
like the Kafka consumers in the real environment (eventual consistency).

Run them as local servers on ports 17591-17595:

    .venv/bin/python -m tests.fakes
"""

from __future__ import annotations

import asyncio
import os
import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

PORTS = {"identity": 17591, "vehicle": 17592, "charging": 17593, "aftersales": 17594, "notification": 17595}
HOOK_HEADERS = ("x-test-data-key", "x-data-pack-id", "x-caller", "x-correlation-id")


@dataclass
class World:
    key: str = "dev-test-data-key"
    event_delay_s: float = 0.2
    customers: dict[str, dict] = field(default_factory=dict)       # userId -> row
    vehicles: dict[str, dict] = field(default_factory=dict)        # vin -> row
    charge: dict[str, dict] = field(default_factory=dict)          # vin -> row
    maintenance: dict[str, dict] = field(default_factory=dict)     # vin -> row
    alerts: list[dict] = field(default_factory=list)
    calls: list[dict] = field(default_factory=list)
    fail: dict[str, int] = field(default_factory=dict)             # "vehicle POST /internal/vehicles" -> status
    pending: set = field(default_factory=set)
    work_s: float = 0.0          # time that a create call takes
    inflight: int = 0
    max_inflight: int = 0


def _pack(request: Request) -> str | None:
    return request.headers.get("x-data-pack-id")


def make_app(service: str, world: World) -> FastAPI:
    app = FastAPI()

    @app.middleware("http")
    async def record(request: Request, call_next):
        if request.url.path.startswith("/__fake"):
            return await call_next(request)
        body = await request.body()
        world.calls.append({"service": service, "method": request.method, "path": request.url.path,
                            "headers": {h: request.headers.get(h) for h in HOOK_HEADERS},
                            "body": body.decode() if body else None})
        if request.headers.get("x-test-data-key") != world.key:
            return JSONResponse({"code": "FORBIDDEN"}, status_code=403)
        injected = world.fail.get(f"{service} {request.method} {request.url.path}")
        if injected:
            return JSONResponse({"code": "INJECTED", "status": injected}, status_code=injected)
        if request.method != "POST":
            return await call_next(request)
        world.inflight += 1
        world.max_inflight = max(world.max_inflight, world.inflight)
        try:
            if world.work_s:
                await asyncio.sleep(world.work_s)
            return await call_next(request)
        finally:
            world.inflight -= 1

    @app.get("/__fake/calls")
    async def calls():
        return world.calls

    def counts(pack_id: str) -> dict[str, int]:
        if service == "identity":
            return {"customers": sum(1 for c in world.customers.values() if c["pack"] == pack_id),
                    "crmContacts": sum(1 for c in world.customers.values() if c["pack"] == pack_id)}
        if service == "vehicle":
            cars = [v for v in world.vehicles.values() if v["pack"] == pack_id]
            return {"vehicles": len(cars), "trips": sum(v["body"].get("trips", 0) for v in cars)}
        if service == "charging":
            n = sum(1 for r in world.charge.values() if r["pack"] == pack_id)
            return {"chargeSettings": n, "climatePresets": n}
        if service == "aftersales":
            return {"maintenance": sum(1 for r in world.maintenance.values() if r["pack"] == pack_id),
                    "serviceRequests": 0}
        return {"alerts": sum(1 for a in world.alerts if a["pack"] == pack_id)}

    @app.get("/internal/test-data/packs/{pack_id}")
    async def pack_counts(pack_id: str):
        return {"packId": pack_id, "service": f"{service}-service", "counts": counts(pack_id)}

    @app.delete("/internal/test-data/packs/{pack_id}")
    async def pack_delete(pack_id: str):
        deleted = counts(pack_id)
        if service == "identity":
            for k in [k for k, c in world.customers.items() if c["pack"] == pack_id]:
                del world.customers[k]
        elif service == "vehicle":
            for k in [k for k, v in world.vehicles.items() if v["pack"] == pack_id]:
                del world.vehicles[k]
        elif service == "charging":
            for k in [k for k, r in world.charge.items() if r["pack"] == pack_id]:
                del world.charge[k]
        elif service == "aftersales":
            for k in [k for k, r in world.maintenance.items() if r["pack"] == pack_id]:
                del world.maintenance[k]
        else:
            world.alerts[:] = [a for a in world.alerts if a["pack"] != pack_id]
        return {"packId": pack_id, "service": f"{service}-service", "deleted": deleted}

    if service == "identity":
        @app.post("/internal/customers")
        async def create_customer(request: Request):
            body = await request.json()
            if any(c["email"] == body["email"] for c in world.customers.values()):
                return JSONResponse({"code": "CONFLICT"}, status_code=409)
            user_id = body.get("userId") or f"usr-{uuid.uuid4()}"
            row = {"userId": user_id, "email": body["email"], "name": body["name"], "role": body.get("role", "CUSTOMER"),
                   "crmContactId": f"C-{user_id}", "pin": body.get("pin"), "pack": _pack(request)}
            world.customers[user_id] = row
            return JSONResponse({k: row[k] for k in ("userId", "email", "name", "role", "crmContactId")},
                                status_code=201)

        @app.get("/internal/customers")
        async def search(email: str = ""):
            return [{k: c[k] for k in ("userId", "email", "name", "role", "crmContactId")}
                    for c in world.customers.values() if c["email"] == email]

    if service == "vehicle":
        @app.post("/internal/vehicles")
        async def create_vehicle(request: Request):
            body = await request.json()
            if body["ownerUserId"] not in world.customers:
                return JSONResponse({"code": "NOT_FOUND", "detail": "owner unknown"}, status_code=404)
            if body["vin"] in world.vehicles:
                return JSONResponse({"code": "CONFLICT"}, status_code=409)
            pack = _pack(request)
            world.vehicles[body["vin"]] = {"body": body, "pack": pack}
            vin, ev = body["vin"], body["powertrain"] == "EV"

            async def consume_event() -> None:  # VehicleEnrolled -> charging and aftersales
                await asyncio.sleep(world.event_delay_s)
                if vin not in world.vehicles:
                    return
                if ev:
                    world.charge[vin] = {"pack": pack, "acTargetPct": 80, "dcTargetPct": 90}
                world.maintenance[vin] = {"pack": pack, "odometerMi": body["initialState"].get("odometerMi")}

            task = asyncio.get_running_loop().create_task(consume_event())
            world.pending.add(task)
            task.add_done_callback(world.pending.discard)
            return JSONResponse({**body, "enrolled": True}, status_code=201)

        @app.get("/internal/vehicles/{vin}")
        async def get_vehicle(vin: str):
            row = world.vehicles.get(vin)
            if row is None:
                return JSONResponse({"code": "NOT_FOUND"}, status_code=404)
            return row["body"]

    if service == "notification":
        @app.post("/internal/test-data/alerts")
        async def seed_alert(request: Request):
            body = await request.json()
            world.alerts.append({**body, "pack": _pack(request)})
            return JSONResponse({**body, "id": body.get("id") or f"alr-{uuid.uuid4().hex[:6]}"}, status_code=201)

    return app


def build(world: World | None = None) -> tuple[World, dict[str, FastAPI]]:
    world = world or World()
    return world, {name: make_app(name, world) for name in PORTS}


class HostRouter(httpx.AsyncBaseTransport):
    """httpx transport that sends http://<service>/... to the fake app of that service, in process."""

    def __init__(self, apps: dict[str, FastAPI]) -> None:
        self.transports = {name: httpx.ASGITransport(app=app) for name, app in apps.items()}

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        transport = self.transports.get(request.url.host)
        if transport is None:
            raise httpx.ConnectError(f"no fake for host {request.url.host}", request=request)
        return await transport.handle_async_request(request)


async def _serve() -> None:
    import uvicorn

    world, apps = build(World(key=os.environ.get("TEST_DATA_KEY", "dev-test-data-key"),
                              event_delay_s=float(os.environ.get("FAKE_EVENT_DELAY_S", "1.0"))))
    servers = [uvicorn.Server(uvicorn.Config(apps[name], host="127.0.0.1", port=port, log_level="warning"))
               for name, port in PORTS.items()]
    print({name: f"http://127.0.0.1:{port}" for name, port in PORTS.items()}, flush=True)
    await asyncio.gather(*(s.serve() for s in servers))


if __name__ == "__main__":
    asyncio.run(_serve())
