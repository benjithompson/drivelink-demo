"""Component tests: the whole service, in process, against fake owner services (tests/fakes.py)."""

from __future__ import annotations

import asyncio
import csv
import io
from contextlib import asynccontextmanager
from datetime import timedelta

import httpx
import pytest

from app.config import Settings
from app.main import create_app
from app.provisioner import utcnow
from app.store import MemoryStore
from tests.fakes import HostRouter, World, build

KEY = "dev-test-data-key"
H = {"X-Test-Data-Key": KEY}
BASE = "/qe/test-data/v1"
TEARDOWN_ORDER = ["notification", "aftersales", "charging", "vehicle", "identity"]


def settings() -> Settings:
    s = Settings()
    s.test_data_key = KEY
    s.gateway_public_url = "http://localhost:8000"
    s.owner_urls = {name: f"http://{name}" for name in ("identity", "vehicle", "charging", "aftersales", "notification")}
    s.consistency_poll_s = 0.05
    s.consistency_timeout_s = 3
    s.wait_timeout_s = 20
    s.baseline_enabled = False
    return s


@asynccontextmanager
async def running(world: World | None = None):
    world, apps = build(world or World(key=KEY, event_delay_s=0.1))
    store = MemoryStore()
    app = create_app(settings(), store=store, transport=HostRouter(apps), background=False)
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://tdm") as client:
            try:
                yield client, world, app
            finally:
                for task in list(world.pending):
                    task.cancel()


def owner_calls(world: World, pack_id: str):
    return [c for c in world.calls if c["headers"]["x-data-pack-id"] == pack_id]


async def test_ev_owner_pack_lifecycle():
    async with running() as (client, world, _app):
        r = await client.post(f"{BASE}/packs?wait=true", headers={**H, "X-Correlation-Id": "corr-ev-1"},
                              json={"template": "ev-owner", "label": "component test"})
        assert r.status_code == 201, r.text
        pack = r.json()
        pid = pack["packId"]
        assert pack["status"] == "READY" and pack["gatewayUrl"] == "http://localhost:8000"
        assert pack["createdAt"] and pack["expiresAt"] and pack["consistency"]["consistent"] is True
        [cust] = pack["customers"]
        assert cust["email"] == f"{pid}.u01@drivelink.test" and len(cust["password"]) == 12
        assert cust["userId"].startswith("usr-") and cust["crmContactId"] == f"C-{cust['userId']}"
        [car] = cust["vehicles"]
        assert car["powertrain"] == "EV" and len(car["vin"]) == 17 and car["model"] and car["nickname"]
        assert r.headers["location"] == f"{BASE}/packs/{pid}"

        # Every provisioning call carries the four headers.
        calls = owner_calls(world, pid)
        assert calls
        for c in calls:
            assert c["headers"] == {"x-test-data-key": KEY, "x-data-pack-id": pid,
                                    "x-caller": "test-data-service", "x-correlation-id": "corr-ev-1"}
        assert [c["service"] for c in calls if c["method"] == "POST"] == ["identity", "vehicle"]

        csv_resp = await client.get(f"{BASE}/packs/{pid}/export.csv", headers=H)
        assert csv_resp.status_code == 200 and csv_resp.headers["content-type"].startswith("text/csv")
        rows = list(csv.DictReader(io.StringIO(csv_resp.text)))
        assert rows == [{"email": cust["email"], "password": cust["password"], "pin": cust["pin"],
                         "userId": cust["userId"], "vin": car["vin"], "powertrain": "EV",
                         "nickname": car["nickname"], "crmContactId": cust["crmContactId"], "packId": pid}]

        cons = (await client.get(f"{BASE}/packs/{pid}/consistency", headers=H)).json()
        assert cons["consistent"] is True
        assert cons["services"]["charging"]["expected"] == {"chargeSettings": 1}
        assert cons["services"]["aftersales"]["actual"]["maintenance"] == 1

        listed = (await client.get(f"{BASE}/packs?status=READY", headers=H)).json()
        assert [p["packId"] for p in listed] == [pid]

        world.calls.clear()
        d = await client.delete(f"{BASE}/packs/{pid}", headers=H)
        assert d.status_code == 200 and d.json()["status"] == "DELETED"
        assert [(c["service"], c["method"], c["path"]) for c in world.calls] == [
            (s, "DELETE", f"/internal/test-data/packs/{pid}") for s in TEARDOWN_ORDER]
        assert not world.customers and not world.vehicles and not world.charge and not world.maintenance
        assert (await client.get(f"{BASE}/packs/{pid}", headers=H)).json()["status"] == "DELETED"
        assert (await client.get(f"{BASE}/packs/{pid}/export.csv", headers=H)).status_code == 409


async def test_async_create_then_poll_without_prefix():
    async with running() as (client, _world, _app):
        r = await client.post("/v1/packs", headers=H, json={"template": "two-car-household", "tripsPerVehicle": 2})
        assert r.status_code == 202
        assert r.json()["status"] == "PROVISIONING"
        pid = r.json()["packId"]
        for _ in range(100):
            pack = (await client.get(f"/v1/packs/{pid}", headers=H)).json()
            if pack["status"] != "PROVISIONING":
                break
            await asyncio.sleep(0.05)
        assert pack["status"] == "READY"
        assert [v["powertrain"] for v in pack["customers"][0]["vehicles"]] == ["EV", "ICE"]
        assert pack["consistency"]["services"]["charging"]["expected"] == {"chargeSettings": 1}


async def test_fleet_uses_bounded_parallelism():
    world = World(key=KEY, event_delay_s=0.05, work_s=0.02)
    async with running(world) as (client, world, _app):
        r = await client.post(f"{BASE}/packs?wait=true", headers=H, json={"template": "fleet", "customers": 60})
        assert r.status_code == 201, r.text
        pack = r.json()
        assert pack["counts"] == {"customers": 60, "vehicles": 60}
        assert 1 < world.max_inflight <= 8
        assert len({c["email"] for c in pack["customers"]}) == 60
        assert len({v["vin"] for c in pack["customers"] for v in c["vehicles"]}) == 60


async def test_failure_sets_failed_and_tears_down():
    world = World(key=KEY, event_delay_s=0.05)
    world.fail["vehicle POST /internal/vehicles"] = 500
    async with running(world) as (client, world, _app):
        r = await client.post(f"{BASE}/packs?wait=true", headers=H, json={"template": "ev-owner"})
        assert r.status_code == 502
        pid = r.json()["packId"]
        pack = (await client.get(f"{BASE}/packs/{pid}", headers=H)).json()
        assert pack["status"] == "FAILED" and "vehicle POST /internal/vehicles -> 500" in pack["error"]
        assert pack["teardown"]["ok"] is True
        deletes = [c["service"] for c in owner_calls(world, pid) if c["method"] == "DELETE"]
        assert deletes == TEARDOWN_ORDER
        assert not world.customers


async def test_consistency_timeout_fails_pack():
    world = World(key=KEY, event_delay_s=30)  # the derived data never arrives in time
    async with running(world) as (client, world, app):
        app.state.settings.consistency_timeout_s = 0.3
        r = await client.post(f"{BASE}/packs?wait=true", headers=H, json={"template": "ev-owner"})
        assert r.status_code == 502
        assert "consistency check timed out" in r.json()["detail"]


async def test_agent_pack_and_csv():
    async with running() as (client, world, _app):
        r = await client.post(f"{BASE}/packs?wait=true", headers=H, json={"template": "agent"})
        assert r.status_code == 201, r.text
        [agent] = r.json()["customers"]
        assert agent["role"] == "AGENT" and agent["vehicles"] == []
        assert next(iter(world.customers.values()))["role"] == "AGENT"
        rows = list(csv.DictReader(io.StringIO((await client.get(
            f"{BASE}/packs/{r.json()['packId']}/export.csv", headers=H)).text)))
        assert len(rows) == 1 and rows[0]["vin"] == "" and rows[0]["email"] == agent["email"]


async def test_baseline_pack():
    async with running() as (client, world, _app):
        r = await client.post(f"{BASE}/baseline", headers=H)
        assert r.status_code == 201, r.text
        pack = r.json()
        assert pack["packId"] == "baseline" and pack["status"] == "READY" and pack["expiresAt"] is None
        alex = pack["customers"][0]
        assert alex["userId"] == "usr-1001" and alex["email"] == "alex.rivera@drivelink.test"
        assert [v["vin"] for v in alex["vehicles"]] == ["DLEV26AURA0000101", "DLGS25SLACE000202"]
        assert pack["customers"][1]["email"] == "agent@drivelink.test"
        assert [a["id"] for a in world.alerts] == ["alr-901", "alr-900"]
        assert all(a["userId"] == "usr-1001" and a["pack"] == "baseline" for a in world.alerts)
        # Again: the old baseline is torn down first, so no duplicates.
        r2 = await client.post(f"{BASE}/baseline", headers=H)
        assert r2.status_code == 201
        assert len(world.customers) == 2 and len(world.alerts) == 2
        assert (await client.delete(f"{BASE}/packs/baseline", headers=H)).status_code == 409


async def test_baseline_loop_creates_baseline_once():
    async with running() as (client, world, app):
        prov = app.state.provisioner
        await asyncio.wait_for(prov.baseline_loop(), 10)
        assert (await client.get(f"{BASE}/packs/baseline", headers=H)).json()["status"] == "READY"
        world.calls.clear()
        await asyncio.wait_for(prov.baseline_loop(), 10)  # present: no new provisioning
        assert not [c for c in world.calls if c["method"] == "POST"]


async def test_expiry():
    async with running() as (client, world, app):
        pid = (await client.post(f"{BASE}/packs?wait=true", headers=H, json={"template": "ice-owner",
                                                                           "ttlMinutes": 5})).json()["packId"]
        store = app.state.store
        await store.update(pid, expires_at=utcnow() - timedelta(seconds=1))
        assert await app.state.provisioner.expire_due() == 1
        assert (await client.get(f"{BASE}/packs/{pid}", headers=H)).json()["status"] == "EXPIRED"
        assert not world.vehicles


async def test_guards_and_errors():
    async with running() as (client, _world, _app):
        assert (await client.get(f"{BASE}/templates")).status_code == 403
        assert (await client.get(f"{BASE}/templates", headers={"X-Test-Data-Key": "wrong"})).status_code == 403
        t = await client.get(f"{BASE}/templates", headers=H)
        assert [x["name"] for x in t.json()] == ["ev-owner", "ice-owner", "two-car-household", "fleet", "agent"]
        bad = await client.post(f"{BASE}/packs", headers=H, json={"template": "boat"})
        assert bad.status_code == 400 and bad.headers["content-type"].startswith("application/problem+json")
        assert bad.json()["code"] == "INVALID_REQUEST" and bad.json()["correlationId"]
        assert (await client.get(f"{BASE}/packs/pk-zzzzzz", headers=H)).status_code == 404
        assert (await client.get(f"{BASE}/nothing", headers=H)).status_code == 404
        assert (await client.get(f"{BASE}/packs?status=WEIRD", headers=H)).status_code == 400
        health = await client.get("/healthz")
        assert health.json() == {"status": "UP", "service": "test-data-service", "version": "1.0.0",
                                 "dependencies": {"postgres": "UP"}}


async def test_parallel_packs():
    async with running() as (client, world, _app):
        results = await asyncio.gather(*(client.post(f"{BASE}/packs?wait=true", headers=H,
                                                     json={"template": "ev-owner", "label": f"p{i}"})
                                         for i in range(10)))
        assert [r.status_code for r in results] == [201] * 10
        assert len({r.json()["packId"] for r in results}) == 10
        assert len(world.vehicles) == 10


@pytest.mark.parametrize("path", ["/qe/test-data/healthz", "/healthz"])
async def test_health_paths(path):
    async with running() as (client, _w, app):
        app.state.store.up = False
        r = await client.get(path)
        assert r.status_code == 503 and r.json()["status"] == "DOWN"
