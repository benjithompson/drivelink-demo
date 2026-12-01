"""Component tests: the HTTP API with an in-memory store, a recording publisher and the fake TSP."""

from __future__ import annotations

import pytest

from app.main import load_seed
from tests.conftest import EV_VIN, ICE_VIN, OTHER, PACK, TEST_DATA_KEY, TSP_KEY, auth

CONTRACT_UNKNOWN_VIN = {
    "type": "https://drivelink.test/problems/not-found",
    "title": "Vehicle not found",
    "status": 404,
    "detail": "No vehicle with this VIN on the account.",
    "code": "NOT_FOUND",
}
CONTRACT_ICE = {
    "type": "https://drivelink.test/problems/not-supported",
    "title": "Not supported",
    "status": 404,
    "detail": "This vehicle does not support charging.",
    "code": "NOT_FOUND",
}


def new_limits(ac: int = 70, dc: int = 100) -> dict:
    return load_seed("charge-settings.json") | {"acTargetPct": ac, "dcTargetPct": dc}


def without_cid(body: dict) -> dict:
    return {k: v for k, v in body.items() if k != "correlationId"}


async def test_healthz_up(client):
    resp = await client.get("/healthz")
    assert resp.status_code == 200
    assert resp.json() == {"status": "UP", "service": "charging-service", "version": "1.0.0", "dependencies": {"mongo": "UP", "kafka": "UP"}}


async def test_healthz_down_when_the_store_is_down(client, store):
    store.healthy = False
    resp = await client.get("/healthz")
    assert resp.status_code == 503 and resp.json()["status"] == "DOWN" and resp.json()["dependencies"]["mongo"] == "DOWN"


async def test_get_charge_settings_returns_the_seed(client, with_cars):
    resp = await client.get(f"/v1/vehicles/{EV_VIN}/charge-settings", headers=auth())
    assert resp.status_code == 200
    assert resp.json() == load_seed("charge-settings.json")


async def test_correlation_id_is_echoed_or_made(client, with_cars):
    resp = await client.get(f"/v1/vehicles/{EV_VIN}/charge-settings", headers=auth() | {"X-Correlation-Id": "cid-123"})
    assert resp.headers["X-Correlation-Id"] == "cid-123"
    resp = await client.get(f"/v1/vehicles/{EV_VIN}/charge-settings", headers=auth())
    assert len(resp.headers["X-Correlation-Id"]) == 36


@pytest.mark.parametrize("path", ["charge-settings", "climate-presets"])
async def test_missing_token_is_401_token_expired(client, with_cars, path):
    resp = await client.get(f"/v1/vehicles/{EV_VIN}/{path}", headers={"X-Correlation-Id": "cid-401"})
    assert resp.status_code == 401
    assert resp.headers["content-type"] == "application/problem+json"
    body = resp.json()
    assert body["code"] == "TOKEN_EXPIRED" and body["title"] == "Session expired" and body["correlationId"] == "cid-401"


async def test_ice_car_has_no_charge_settings(client, with_cars):
    resp = await client.get(f"/v1/vehicles/{ICE_VIN}/charge-settings", headers=auth())
    assert resp.status_code == 404 and without_cid(resp.json()) == CONTRACT_ICE
    resp = await client.put(f"/v1/vehicles/{ICE_VIN}/charge-settings", headers=auth(), json=new_limits())
    assert resp.status_code == 404 and without_cid(resp.json()) == CONTRACT_ICE


@pytest.mark.parametrize("vin", [EV_VIN, "DLEV26UNKNWN00009"])
async def test_not_owned_or_unknown_vin_is_404(client, with_cars, vin):
    resp = await client.get(f"/v1/vehicles/{vin}/charge-settings", headers=auth(OTHER if vin == EV_VIN else "usr-owner-1"))
    assert resp.status_code == 404 and without_cid(resp.json()) == CONTRACT_UNKNOWN_VIN
    resp = await client.get(f"/v1/vehicles/{vin}/climate-presets", headers=auth(OTHER if vin == EV_VIN else "usr-owner-1"))
    assert resp.status_code == 404 and resp.json()["code"] == "NOT_FOUND"


async def test_put_charge_settings_stores_calls_tsp_and_publishes(client, with_cars, fake_tsp, publisher):
    headers = auth() | {"X-Correlation-Id": "cid-put", "X-Scenario": "fast"}
    resp = await client.put(f"/v1/vehicles/{EV_VIN}/charge-settings", headers=headers, json=new_limits())
    assert resp.status_code == 200
    assert resp.json() == new_limits()
    assert (await client.get(f"/v1/vehicles/{EV_VIN}/charge-settings", headers=auth())).json() == new_limits()

    [call] = fake_tsp.state.calls
    assert call["path"] == f"/tsp/v1/vehicles/{EV_VIN}/charge-limits"
    assert call["body"] == {"acTargetPct": 70, "dcTargetPct": 100}
    assert call["headers"]["x-tsp-api-key"] == TSP_KEY
    assert call["headers"]["x-correlation-id"] == "cid-put"
    assert call["headers"]["x-scenario"] == "fast"

    [(topic, key, event)] = publisher.events
    assert (topic, key) == ("energy.charging.v1", EV_VIN)
    assert event["type"] == "ChargeSettingsChanged" and event["correlationId"] == "cid-put" and event["dataPackId"] == PACK
    assert event["data"] == {"vin": EV_VIN, "acTargetPct": 70, "dcTargetPct": 100}


async def test_put_invalid_limits_is_400_like_the_contract(client, with_cars, fake_tsp, publisher):
    resp = await client.put(f"/v1/vehicles/{EV_VIN}/charge-settings", headers=auth(), json=new_limits(ac=85))
    assert resp.status_code == 400
    assert without_cid(resp.json()) == {
        "type": "https://drivelink.test/problems/invalid-request",
        "title": "Invalid request",
        "status": 400,
        "detail": "acTargetPct must be a multiple of 10 between 50 and 100.",
        "code": "INVALID_REQUEST",
    }
    assert fake_tsp.state.calls == [] and publisher.events == []


async def test_put_with_tsp_failure_is_500_and_keeps_the_old_settings(client, with_cars, publisher):
    resp = await client.put(f"/v1/vehicles/{EV_VIN}/charge-settings", headers=auth() | {"X-Scenario": "server-error"}, json=new_limits())
    assert resp.status_code == 500 and resp.json()["code"] == "INTERNAL"
    assert (await client.get(f"/v1/vehicles/{EV_VIN}/charge-settings", headers=auth())).json()["acTargetPct"] == 80
    assert publisher.events == []


async def test_climate_presets_get_and_put(client, with_cars):
    resp = await client.get(f"/v1/vehicles/{EV_VIN}/climate-presets", headers=auth())
    assert resp.status_code == 200 and resp.json() == load_seed("climate-presets.json")
    presets = {"presets": load_seed("climate-presets.json")["presets"][:2]}
    presets["presets"][0]["name"] = "Mild"
    resp = await client.put(f"/v1/vehicles/{EV_VIN}/climate-presets", headers=auth(), json=presets)
    assert resp.status_code == 200 and resp.json() == presets
    assert (await client.get(f"/v1/vehicles/{EV_VIN}/climate-presets", headers=auth())).json() == presets


async def test_ice_car_has_climate_presets(client, with_cars):
    resp = await client.get(f"/v1/vehicles/{ICE_VIN}/climate-presets", headers=auth())
    assert resp.status_code == 200 and resp.json() == load_seed("climate-presets.json")
    presets = {"presets": load_seed("climate-presets.json")["presets"][:1]}
    resp = await client.put(f"/v1/vehicles/{ICE_VIN}/climate-presets", headers=auth(), json=presets)
    assert resp.status_code == 200 and resp.json() == presets


async def test_climate_presets_invalid_is_400(client, with_cars):
    presets = load_seed("climate-presets.json")["presets"]
    resp = await client.put(f"/v1/vehicles/{EV_VIN}/climate-presets", headers=auth(), json={"presets": presets * 2})
    assert resp.status_code == 400 and resp.json()["code"] == "INVALID_REQUEST"


async def test_internal_charge_settings_without_token(client, with_cars, fake_tsp):
    resp = await client.get(f"/internal/vehicles/{EV_VIN}/charge-settings", headers={"X-Caller": "care-bff"})
    assert resp.status_code == 200 and resp.json()["acTargetPct"] == 80
    resp = await client.put(
        f"/internal/vehicles/{EV_VIN}/charge-settings",
        headers={"X-Caller": "care-bff", "X-Actor": "usr-agent-1"},
        json=new_limits(ac=60, dc=80),
    )
    assert resp.status_code == 200 and resp.json()["acTargetPct"] == 60
    assert fake_tsp.state.calls[-1]["body"] == {"acTargetPct": 60, "dcTargetPct": 80}
    resp = await client.get(f"/internal/vehicles/{ICE_VIN}/charge-settings")
    assert resp.status_code == 404 and resp.json()["type"].endswith("/not-supported")


async def test_test_data_hooks_need_the_key(client, with_cars):
    assert (await client.get(f"/internal/test-data/packs/{PACK}")).status_code == 403
    assert (await client.get(f"/internal/test-data/packs/{PACK}", headers={"X-Test-Data-Key": "wrong"})).status_code == 403


async def test_test_data_hooks_count_and_teardown(client, with_cars):
    key = {"X-Test-Data-Key": TEST_DATA_KEY}
    resp = await client.get(f"/internal/test-data/packs/{PACK}", headers=key)
    assert resp.json() == {"packId": PACK, "service": "charging-service", "counts": {"chargeSettings": 1, "climatePresets": 2, "owners": 2}}
    resp = await client.delete(f"/internal/test-data/packs/{PACK}", headers=key)
    assert resp.json() == {"packId": PACK, "service": "charging-service", "deleted": {"chargeSettings": 1, "climatePresets": 2, "owners": 2}}
    resp = await client.get(f"/internal/test-data/packs/{PACK}", headers=key)
    assert resp.json()["counts"] == {"chargeSettings": 0, "climatePresets": 0, "owners": 0}
    assert (await client.get(f"/v1/vehicles/{EV_VIN}/charge-settings", headers=auth())).status_code == 404


async def test_test_data_hooks_off(settings, store, publisher):
    import dataclasses

    import httpx

    from app.main import create_app

    app = create_app(dataclasses.replace(settings, test_data_enabled=False), store=store, publisher=publisher, run_consumer=False)
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://charging") as c:
            resp = await c.get(f"/internal/test-data/packs/{PACK}", headers={"X-Test-Data-Key": TEST_DATA_KEY})
    assert resp.status_code == 404


async def test_unknown_path_is_a_problem(client):
    resp = await client.get("/nothing-here")
    assert resp.status_code == 404 and resp.headers["content-type"] == "application/problem+json"
