"""Component tests: the HTTP API with an in-memory store, a recording publisher and the fake DMS."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from tests.conftest import BOOKING, EV_VIN, ICE_VIN, OTHER, OWNER, PACK, TEST_DATA_KEY, auth

SEEDS = Path(__file__).resolve().parent.parent / "app" / "seeds"
NOT_FOUND = {
    "type": "https://drivelink.test/problems/not-found",
    "title": "Not found",
    "status": 404,
    "detail": "No vehicle with this VIN on the account.",
    "code": "NOT_FOUND",
}


def seed(name: str) -> dict:
    return json.loads((SEEDS / name).read_text())


def without_cid(body: dict) -> dict:
    return {k: v for k, v in body.items() if k != "correlationId"}


async def test_healthz(client, store):
    resp = await client.get("/healthz")
    assert resp.status_code == 200
    assert resp.json() == {"status": "UP", "service": "aftersales-service", "version": "1.0.0", "dependencies": {"postgres": "UP", "kafka": "UP"}}
    store.healthy = False
    resp = await client.get("/healthz")
    assert resp.status_code == 503 and resp.json()["dependencies"]["postgres"] == "DOWN"


async def test_maintenance_of_the_ev_matches_the_contract_example(client, with_cars, fake_dms):
    resp = await client.get(f"/v1/vehicles/{EV_VIN}/maintenance", headers=auth() | {"X-Correlation-Id": "cid-m"})
    assert resp.status_code == 200
    assert resp.json() == seed("maintenance-ev.json")
    assert resp.headers["X-Correlation-Id"] == "cid-m"
    [call] = fake_dms.state.calls
    assert call["action"] == "urn:dms:GetDealer" and call["values"] == {"DealerCode": "sc-204"}
    assert call["headers"]["x-correlation-id"] == "cid-m"


async def test_maintenance_of_the_ice_matches_the_contract_example(client, with_cars):
    resp = await client.get(f"/v1/vehicles/{ICE_VIN}/maintenance", headers=auth())
    assert resp.status_code == 200 and resp.json() == seed("maintenance-ice.json")


async def test_dealer_is_cached(client, with_cars, fake_dms):
    for _ in range(3):
        await client.get(f"/v1/vehicles/{EV_VIN}/maintenance", headers=auth())
    assert len(fake_dms.state.calls) == 1


async def test_maintenance_not_owned_is_404(client, with_cars):
    resp = await client.get(f"/v1/vehicles/{EV_VIN}/maintenance", headers=auth(OTHER))
    assert resp.status_code == 404 and without_cid(resp.json()) == NOT_FOUND
    resp = await client.get("/v1/vehicles/DLEV26UNKNWN00009/maintenance", headers=auth())
    assert resp.status_code == 404


async def test_missing_token_is_401(client, with_cars):
    resp = await client.get(f"/v1/vehicles/{EV_VIN}/maintenance")
    assert resp.status_code == 401 and resp.json()["code"] == "TOKEN_EXPIRED"
    assert resp.headers["content-type"] == "application/problem+json"


async def test_service_request_confirmed(client, with_cars, fake_dms, publisher, store):
    headers = auth() | {"X-Correlation-Id": "cid-book", "X-Scenario": "default"}
    resp = await client.post(f"/v1/vehicles/{EV_VIN}/service-requests", headers=headers, json=BOOKING)
    assert resp.status_code == 201
    body = resp.json()
    assert body["status"] == "CONFIRMED" and body["requestId"].startswith("srq-")

    book = [c for c in fake_dms.state.calls if c["action"] == "urn:dms:BookAppointment"][0]
    assert book["values"] == {
        "Vin": EV_VIN, "DealerCode": "sc-204", "RequestedDate": "2026-12-09",
        "Concern": "Tire rotation; Please also check the 12 V battery.", "CustomerRef": OWNER,
    }
    assert book["headers"]["soapaction"] == '"urn:dms:BookAppointment"'
    assert book["headers"]["x-scenario"] == "default" and book["headers"]["x-correlation-id"] == "cid-book"

    [(topic, key, event)] = publisher.events
    assert (topic, key, event["type"]) == ("aftersales.service-request.v1", EV_VIN, "ServiceRequestConfirmed")
    assert event["correlationId"] == "cid-book" and event["dataPackId"] == PACK
    assert event["data"] == {
        "requestId": body["requestId"], "vin": EV_VIN, "ownerUserId": OWNER, "dmsAppointmentId": "APT-500001",
        "date": "2026-12-09", "dealerName": "Harborview Auto Service",
    }
    [row] = await store.list_service_requests(EV_VIN)
    assert row["status"] == "CONFIRMED" and row["dmsAppointmentId"] == "APT-500001" and row["channel"] == "APP"


async def test_service_request_declined_on_no_slots(client, with_cars, publisher, store):
    resp = await client.post(f"/v1/vehicles/{EV_VIN}/service-requests", headers=auth() | {"X-Scenario": "dms-no-slots"}, json=BOOKING)
    assert resp.status_code == 201 and resp.json()["status"] == "DECLINED"
    [(_, _, event)] = publisher.events
    assert event["type"] == "ServiceRequestDeclined" and "dmsAppointmentId" not in event["data"]
    assert event["data"]["dealerName"] == "Harborview Auto Service" and event["data"]["date"] == "2026-12-09"
    [row] = await store.list_service_requests(EV_VIN)
    assert row["status"] == "DECLINED" and row["dmsFault"] == "soap:Server: NoAvailability"


@pytest.mark.parametrize(
    "payload,detail",
    [
        ({"preferredDate": "2026-12-09"}, "serviceCenterId: Field required."),
        ({"serviceCenterId": "sc-204"}, "preferredDate: Field required."),
        ({"serviceCenterId": "sc-204", "preferredDate": "next week"}, "preferredDate: "),
        (BOOKING | {"notes": "x" * 501}, "notes: "),
    ],
)
async def test_service_request_invalid_is_400(client, with_cars, publisher, payload, detail):
    resp = await client.post(f"/v1/vehicles/{EV_VIN}/service-requests", headers=auth(), json=payload)
    assert resp.status_code == 400
    body = resp.json()
    assert body["code"] == "INVALID_REQUEST" and body["type"] == "https://drivelink.test/problems/invalid-request"
    assert body["title"] == "Invalid request" and body["detail"].startswith(detail)
    assert publisher.events == []


async def test_service_request_when_dms_is_down_is_500_and_stays_requested(app, client, with_cars, store, publisher, fake_dms):
    @fake_dms.middleware("http")
    async def broken(request, call_next):
        from fastapi.responses import PlainTextResponse

        return PlainTextResponse("bad gateway", status_code=502)

    resp = await client.post(f"/v1/vehicles/{EV_VIN}/service-requests", headers=auth(), json=BOOKING)
    assert resp.status_code == 500 and resp.json()["code"] == "INTERNAL"
    [row] = await store.list_service_requests(EV_VIN)
    assert row["status"] == "REQUESTED" and publisher.events == []


async def test_internal_service_requests(client, with_cars):
    resp = await client.post(f"/internal/vehicles/{EV_VIN}/service-requests", headers={"X-Caller": "care-bff"}, json=BOOKING)
    assert resp.status_code == 400 and "X-Actor" in resp.json()["detail"]
    resp = await client.post(
        f"/internal/vehicles/{EV_VIN}/service-requests", headers={"X-Caller": "care-bff", "X-Actor": "usr-agent-1"}, json=BOOKING
    )
    assert resp.status_code == 201 and resp.json()["status"] == "CONFIRMED"
    await client.post(f"/v1/vehicles/{EV_VIN}/service-requests", headers=auth() | {"X-Scenario": "dms-no-slots"}, json=BOOKING)

    resp = await client.get(f"/internal/vehicles/{EV_VIN}/service-requests", headers={"X-Caller": "care-bff"})
    assert resp.status_code == 200
    rows = resp.json()
    assert [r["status"] for r in rows] == ["DECLINED", "CONFIRMED"]
    assert [r["channel"] for r in rows] == ["APP", "CARE"]
    assert set(rows[0]) == {"requestId", "vin", "status", "serviceCenterId", "preferredDate", "dmsAppointmentId", "createdAt", "channel"}
    assert rows[1]["dmsAppointmentId"].startswith("APT-") and rows[0]["dmsAppointmentId"] is None
    assert (await client.get("/internal/vehicles/DLEV26UNKNWN00009/service-requests")).status_code == 404


async def test_internal_service_centers(client):
    resp = await client.get("/internal/service-centers", headers={"X-Caller": "care-bff"})
    assert resp.status_code == 200
    assert [c["id"] for c in resp.json()] == ["sc-204", "sc-311", "sc-415"]
    assert resp.json()[0] == {"id": "sc-204", "name": "Harborview Auto Service", "address": "120 Marina Way, Harbor District", "phone": "+1 555 0142", "hours": "7am - 6pm"}


async def test_test_data_hooks(client, with_cars):
    await client.post(f"/v1/vehicles/{EV_VIN}/service-requests", headers=auth(), json=BOOKING)
    assert (await client.get(f"/internal/test-data/packs/{PACK}")).status_code == 403
    key = {"X-Test-Data-Key": TEST_DATA_KEY}
    resp = await client.get(f"/internal/test-data/packs/{PACK}", headers=key)
    assert resp.json() == {"packId": PACK, "service": "aftersales-service", "counts": {"maintenance": 2, "serviceRequests": 1, "owners": 2}}
    resp = await client.delete(f"/internal/test-data/packs/{PACK}", headers=key)
    assert resp.json()["deleted"] == {"maintenance": 2, "serviceRequests": 1, "owners": 2}
    assert (await client.get(f"/internal/test-data/packs/{PACK}", headers=key)).json()["counts"] == {"maintenance": 0, "serviceRequests": 0, "owners": 0}
