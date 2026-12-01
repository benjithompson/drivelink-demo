"""Flow (a): the customer unlocks the car in the app (public API). The agent then sees the new
state and the DOOR_UNLOCKED alert in the Care Console API, and the command is in the vehicle audit.

Path of the data: app -> gateway -> vehicle-service -> TSP stand-in; vehicle-service publishes
CommandCompleted -> notification-service makes the alert; care-bff reads vehicle-service and
notification-service.
"""
from __future__ import annotations

import pytest

from care import EVENT_TIMEOUT_S, alerts, live_status, vehicle_360
from testkit import assert_status, poll_command, wait_for

pytestmark = pytest.mark.slow


def _command(api, customer, vin, command_type) -> dict:
    resp = api.send_command(vin, command_type, customer.pin)
    assert_status(resp, 202)
    final, _ = poll_command(api, resp.json()["commandId"])
    assert final["status"] == "SUCCEEDED", final
    return final


def _unlock(api, customer, vin) -> dict:
    return _command(api, customer, vin, "UNLOCK")


def test_customer_unlock_is_visible_to_the_agent(gateway, care, ev_owner):
    customer = ev_owner.customers[0]
    vin = customer.vehicles[0].vin
    api = gateway.signed_in(customer.email, customer.password)

    # test-data-service makes about 1 car in 10 unlocked. Lock it first, so the change is visible.
    if live_status(vehicle_360(care.customer_360(customer.user_id), vin))["locked"] is not True:
        _command(api, customer, vin, "LOCK")
        wait_for(lambda: live_status(vehicle_360(care.customer_360(customer.user_id), vin))["locked"] is True,
                 timeout_s=EVENT_TIMEOUT_S, what="locked=true in Customer 360")

    _unlock(api, customer, vin)

    def agent_view():
        c360 = care.customer_360(customer.user_id)
        unlocked = live_status(vehicle_360(c360, vin))["locked"] is False
        alert = next((a for a in alerts(c360) if a.get("type") == "DOOR_UNLOCKED" and a.get("vin") == vin), None)
        return (c360, alert) if unlocked and alert else None

    c360, alert = wait_for(agent_view, timeout_s=EVENT_TIMEOUT_S, what="locked=false and DOOR_UNLOCKED in Customer 360")
    assert alert["title"] == "Vehicle unlocked"
    # The agent sees the same alert as the customer.
    public = api.get("/v1/alerts", params={"vin": vin})
    assert_status(public, 200)
    assert alert["id"] in {a["id"] for a in public.json()}


@pytest.mark.audit
def test_customer_unlock_is_in_the_vehicle_audit(gateway, ev_owner, vehicle_audit):
    customer = ev_owner.customers[0]
    vin = customer.vehicles[0].vin
    api = gateway.signed_in(customer.email, customer.password)
    final = _unlock(api, customer, vin)

    entries = vehicle_audit(vin)
    entry = next((e for e in entries if e.get("commandId") == final["commandId"]), None)
    assert entry is not None, f"command {final['commandId']} is not in the audit: {entries[:5]}"
    assert entry.get("type") == "UNLOCK"
    assert entry.get("status") == "SUCCEEDED"
    actor = entry.get("actor")
    if actor is not None:
        assert customer.user_id in str(actor), f"the actor must be the customer: {entry}"
