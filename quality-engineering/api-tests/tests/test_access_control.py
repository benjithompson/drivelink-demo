"""Ownership: a customer gets 404 NOT_FOUND for a VIN of another customer (ARCHITECTURE.md section 3).

The other customer comes from a second pack (template ev-owner), never from the baseline pack.
"""
from __future__ import annotations

import pytest

from testkit import assert_problem, assert_status

READS = [
    ("getVehicleStatus", "/status"),
    ("getVehicleLocation", "/location"),
    ("listTrips", "/trips"),
    ("getChargeSettings", "/charge-settings"),
    ("getClimatePresets", "/climate-presets"),
    ("getMaintenance", "/maintenance"),
]


@pytest.fixture(scope="module")
def foreign_vin(other_customer) -> str:
    return other_customer.vehicle("EV").vin


@pytest.mark.parametrize("operation_id,suffix", READS, ids=[r[0] for r in READS])
def test_read_of_a_foreign_vin_is_404(api, contract, foreign_vin, operation_id, suffix):
    resp = api.get(f"/v1/vehicles/{foreign_vin}{suffix}")
    assert_problem(resp, 404, "NOT_FOUND")
    contract.validate_response(operation_id, resp)


def test_command_on_a_foreign_vin_is_404(api, contract, customer, foreign_vin):
    resp = api.send_command(foreign_vin, "UNLOCK", customer.pin)
    assert_problem(resp, 404, "NOT_FOUND")
    contract.validate_response("sendCommand", resp)


def test_charge_update_on_a_foreign_vin_is_404(api, foreign_vin):
    resp = api.put(f"/v1/vehicles/{foreign_vin}/charge-settings",
                   json={"acTargetPct": 50, "dcTargetPct": 50, "schedules": []})
    assert_problem(resp, 404, "NOT_FOUND")


def test_service_request_on_a_foreign_vin_is_404(api, foreign_vin):
    resp = api.post(f"/v1/vehicles/{foreign_vin}/service-requests",
                    json={"serviceCenterId": "sc-204", "preferredDate": "2030-01-15"})
    assert_problem(resp, 404, "NOT_FOUND")


def test_alerts_filter_on_a_foreign_vin_is_empty_or_404(api, foreign_vin):
    resp = api.get("/v1/alerts", params={"vin": foreign_vin})
    if resp.status_code == 200:
        assert resp.json() == [], "the alert list must not show alerts of another customer"
    else:
        assert_problem(resp, 404, "NOT_FOUND")


def test_other_customer_sees_only_own_vehicles(other_api, other_household, household):
    resp = other_api.get("/v1/vehicles")
    assert_status(resp, 200)
    vins = {v["vin"] for v in resp.json()}
    assert vins == set(other_household.vins)
    assert not vins & set(household.vins)


def test_unknown_vin_is_404(api, contract):
    resp = api.get("/v1/vehicles/DLEV26ZZZZZZ99998/status")
    assert_problem(resp, 404, "NOT_FOUND")
    contract.validate_response("getVehicleStatus", resp)


def test_unknown_command_is_404(api, contract):
    resp = api.get("/v1/commands/cmd-does-not-exist", headers={"X-Poll-Attempt": "1"})
    assert_problem(resp, 404, "NOT_FOUND")
    contract.validate_response("getCommand", resp)
