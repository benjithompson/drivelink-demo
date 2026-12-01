"""Read-only calls of the pack customer. Each body must match its contract schema."""
from __future__ import annotations

import pytest

from testkit import assert_problem, assert_status


def test_me_matches_the_manifest(api, contract, customer):
    resp = api.get("/v1/me")
    assert_status(resp, 200)
    me = contract.validate_response("getMe", resp)
    assert me["userId"] == customer.user_id
    assert me["email"] == customer.email
    if customer.name:
        assert me["name"] == customer.name


def test_vehicle_list_is_the_manifest_vins(api, contract, customer):
    resp = api.get("/v1/vehicles")
    assert_status(resp, 200)
    vehicles = contract.validate_response("listVehicles", resp)
    assert sorted(v["vin"] for v in vehicles) == sorted(v.vin for v in customer.vehicles)
    by_vin = {v["vin"]: v for v in vehicles}
    for v in customer.vehicles:
        assert by_vin[v.vin]["powertrain"] == v.powertrain
        if v.nickname:
            assert by_vin[v.vin]["nickname"] == v.nickname


# One parameter per car: the EV and the ICE car of the two-car-household pack.
CARS = ["EV", "ICE"]


@pytest.fixture(params=CARS)
def car(request, customer):
    return customer.vehicle(request.param)


def test_status(api, contract, car):
    resp = api.get(f"/v1/vehicles/{car.vin}/status")
    assert_status(resp, 200)
    status = contract.validate_response("getVehicleStatus", resp)
    assert status["vin"] == car.vin
    assert status["powertrain"] == car.powertrain
    if car.powertrain == "EV":
        assert "batteryPct" in status and "charging" in status
    else:
        assert "fuelPct" in status


def test_location(api, contract, car):
    resp = api.get(f"/v1/vehicles/{car.vin}/location")
    assert_status(resp, 200)
    contract.validate_response("getVehicleLocation", resp)


def test_trips(api, contract, car, trips_per_vehicle):
    resp = api.get(f"/v1/vehicles/{car.vin}/trips")
    assert_status(resp, 200)
    trips = contract.validate_response("listTrips", resp)
    assert len(trips) == trips_per_vehicle
    started = [t["startedAt"] for t in trips]
    assert started == sorted(started, reverse=True), "trips must be newest first"
    unit = "MI_PER_KWH" if car.powertrain == "EV" else "MPG"
    assert all(t.get("efficiencyUnit", unit) == unit for t in trips)


def test_trips_limit(api, contract, car):
    resp = api.get(f"/v1/vehicles/{car.vin}/trips", params={"limit": 2})
    assert_status(resp, 200)
    assert len(contract.validate_response("listTrips", resp)) == 2


def test_climate_presets(api, contract, car):
    resp = api.get(f"/v1/vehicles/{car.vin}/climate-presets")
    assert_status(resp, 200)
    contract.validate_response("getClimatePresets", resp)


def test_maintenance(api, contract, car):
    resp = api.get(f"/v1/vehicles/{car.vin}/maintenance")
    assert_status(resp, 200)
    body = contract.validate_response("getMaintenance", resp)
    assert body["odometerMi"] >= 0


def test_charge_settings_of_the_ev(api, contract, ev):
    resp = api.get(f"/v1/vehicles/{ev.vin}/charge-settings")
    assert_status(resp, 200)
    body = contract.validate_response("getChargeSettings", resp)
    # Seed values of charging-service (ARCHITECTURE.md section 4). test_charging.py restores them.
    assert (body["acTargetPct"], body["dcTargetPct"]) == (80, 90)


def test_charge_settings_of_the_ice_car_is_404(api, contract, ice):
    resp = api.get(f"/v1/vehicles/{ice.vin}/charge-settings")
    assert_problem(resp, 404, "NOT_FOUND")
    contract.validate_response("getChargeSettings", resp)


def test_alert_list_matches_the_schema(api, contract):
    resp = api.get("/v1/alerts")
    assert_status(resp, 200)
    contract.validate_response("listAlerts", resp)
