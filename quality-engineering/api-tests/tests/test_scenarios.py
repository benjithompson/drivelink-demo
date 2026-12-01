"""Scenario propagation: X-Scenario goes from the test, through the gateway and the owner
service, to the upstream stand-in (upstream-sim or a virtual service), unchanged.

A pass proves the whole chain forwards the header (ARCHITECTURE.md sections 2 and 7).
"""
from __future__ import annotations

import datetime as dt

import pytest

from testkit import assert_problem, assert_status, poll_command

pytestmark = pytest.mark.scenario


def test_vehicle_offline_rejects_a_command(api, contract, customer, ev):
    resp = api.send_command(ev.vin, "UNLOCK", customer.pin, scenario="vehicle-offline")
    assert_problem(resp, 409, "VEHICLE_OFFLINE")
    contract.validate_response("sendCommand", resp)


def test_vehicle_offline_status_shows_offline(api, contract, ev):
    resp = api.get(f"/v1/vehicles/{ev.vin}/status", scenario="vehicle-offline")
    assert_status(resp, 200)
    assert contract.validate_response("getVehicleStatus", resp)["connectivity"] == "OFFLINE"


def test_no_scenario_is_online(api, ev):
    """Control: the scenario of one request does not stick to the car."""
    resp = api.get(f"/v1/vehicles/{ev.vin}/status")
    assert_status(resp, 200)
    assert resp.json()["connectivity"] == "ONLINE"


@pytest.mark.slow
def test_command_fails_with_door_open(api, contract, customer, ice):
    resp = api.send_command(ice.vin, "LOCK", customer.pin, scenario="command-fails")
    assert_status(resp, 202)
    command_id = contract.validate_response("sendCommand", resp)["commandId"]
    final, history = poll_command(api, command_id, scenario="command-fails")
    assert final["status"] == "FAILED", history
    assert final["reason"] == "DOOR_OPEN", final
    contract.validate_schema("Command", final)


@pytest.mark.slow
def test_dms_no_slots_declines_the_service_request(api, contract, ice):
    body = {"serviceCenterId": "sc-311", "preferredDate": (dt.date.today() + dt.timedelta(days=21)).isoformat(),
            "notes": "qe-api-tests: dms-no-slots"}
    resp = api.post(f"/v1/vehicles/{ice.vin}/service-requests", json=body, scenario="dms-no-slots")
    assert_status(resp, 201)
    request = contract.validate_response("createServiceRequest", resp)
    assert request["status"] == "DECLINED", request
