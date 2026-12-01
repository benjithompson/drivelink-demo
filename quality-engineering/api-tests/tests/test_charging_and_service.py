"""State changes that must persist: charge limits and service requests."""
from __future__ import annotations

import datetime as dt

import pytest

from testkit import assert_problem, assert_status


@pytest.fixture
def restore_charge_settings(api, ev):
    """Put the charge settings back after the test, so test order does not matter."""
    resp = api.get(f"/v1/vehicles/{ev.vin}/charge-settings")
    assert_status(resp, 200)
    original = resp.json()
    yield original
    api.put(f"/v1/vehicles/{ev.vin}/charge-settings", json=original)


def test_charge_limit_update_persists(api, contract, ev, restore_charge_settings):
    new = dict(restore_charge_settings,
               acTargetPct=70 if restore_charge_settings["acTargetPct"] != 70 else 60,
               dcTargetPct=80 if restore_charge_settings["dcTargetPct"] != 80 else 100)
    resp = api.put(f"/v1/vehicles/{ev.vin}/charge-settings", json=new)
    assert_status(resp, 200)
    body = contract.validate_response("updateChargeSettings", resp)
    assert (body["acTargetPct"], body["dcTargetPct"]) == (new["acTargetPct"], new["dcTargetPct"])

    resp = api.get(f"/v1/vehicles/{ev.vin}/charge-settings")
    assert_status(resp, 200)
    body = contract.validate_response("getChargeSettings", resp)
    assert (body["acTargetPct"], body["dcTargetPct"]) == (new["acTargetPct"], new["dcTargetPct"])


@pytest.mark.parametrize("ac", [75, 40, 110], ids=["not-multiple-of-10", "below-50", "above-100"])
def test_charge_limit_out_of_range_is_400(api, contract, ev, restore_charge_settings, ac):
    resp = api.put(f"/v1/vehicles/{ev.vin}/charge-settings", json=dict(restore_charge_settings, acTargetPct=ac))
    assert_problem(resp, 400, "INVALID_REQUEST")
    contract.validate_response("updateChargeSettings", resp)


def test_charge_update_on_the_ice_car_is_404(api, ice):
    resp = api.put(f"/v1/vehicles/{ice.vin}/charge-settings",
                   json={"acTargetPct": 80, "dcTargetPct": 90, "schedules": []})
    assert_problem(resp, 404, "NOT_FOUND")


@pytest.mark.slow
def test_service_request_is_confirmed(api, contract, ev):
    maintenance = api.get(f"/v1/vehicles/{ev.vin}/maintenance")
    assert_status(maintenance, 200)
    item_ids = [i["id"] for i in maintenance.json()["items"][:1]]
    body = {"serviceCenterId": "sc-204", "preferredDate": (dt.date.today() + dt.timedelta(days=14)).isoformat(),
            "itemIds": item_ids, "notes": "qe-api-tests"}
    resp = api.post(f"/v1/vehicles/{ev.vin}/service-requests", json=body)
    assert_status(resp, 201)
    request = contract.validate_response("createServiceRequest", resp)
    assert request["status"] == "CONFIRMED", request
    assert request["requestId"]


def test_service_request_without_date_is_400(api, contract, ev):
    resp = api.post(f"/v1/vehicles/{ev.vin}/service-requests", json={"serviceCenterId": "sc-204"})
    assert_problem(resp, 400, "INVALID_REQUEST")
    contract.validate_response("createServiceRequest", resp)
