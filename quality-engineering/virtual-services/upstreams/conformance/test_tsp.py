"""TSP contract, ARCHITECTURE.md section 7.1."""
import re

import pytest

from conftest import expect_baseline, is_problem, new_vin

STATE_KEYS = {"vin", "powertrain", "locked", "engineOn", "connectivity", "batteryPct", "rangeMi", "fuelPct",
              "odometerMi", "acTargetPct", "dcTargetPct", "lat", "lon", "capturedAt"}
ISO = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$")
CMD_ID = re.compile(r"^tsp-[A-Za-z0-9]+$")


def ev_body(vin, **over):
    body = {"vin": vin, "powertrain": "EV", "locked": True, "batteryPct": 64, "rangeMi": 201, "fuelPct": None,
            "odometerMi": 1234, "lat": 33.61, "lon": -117.92, "acTargetPct": 80, "dcTargetPct": 90}
    body.update(over)
    return body


def state(tsp, vin, **kw):
    reply = tsp.get(f"/tsp/v1/vehicles/{vin}/state", **kw)
    assert reply.status == 200, reply
    return reply.json()


def command(tsp, vin, ctype, **kw):
    reply = tsp.post(f"/tsp/v1/vehicles/{vin}/commands", {"type": ctype}, **kw)
    assert reply.status == 202, reply
    body = reply.json()
    assert CMD_ID.match(body["tspCommandId"]), body
    assert body["vin"] == vin and body["type"] == ctype and body["status"] == "QUEUED", body
    return body["tspCommandId"]


def poll(tsp, command_id, attempt, scenario=None):
    reply = tsp.get(f"/tsp/v1/commands/{command_id}", headers={"X-Poll-Attempt": str(attempt)}, scenario=scenario)
    assert reply.status == 200, reply
    body = reply.json()
    assert body["tspCommandId"] == command_id, body
    return body, reply.seconds


@pytest.fixture(scope="module")
def ev(tsp):
    """A new EV, enrolled for this module and unenrolled after it."""
    vin = new_vin("EV")
    reply = tsp.post("/tsp/v1/enrollments", ev_body(vin))
    assert reply.status == 201, reply
    yield vin
    tsp.delete(f"/tsp/v1/enrollments/{vin}")


# ---------------------------------------------------------------- enrollment and state

def test_enroll_returns_active_enrollment(tsp):
    vin = new_vin("EV")
    reply = tsp.post("/tsp/v1/enrollments", ev_body(vin))
    try:
        assert reply.status == 201, reply
        assert reply.json() == {"vin": vin, "enrollmentId": f"enr-{vin}", "status": "ACTIVE"}
    finally:
        tsp.delete(f"/tsp/v1/enrollments/{vin}")


def test_state_of_new_ev_has_the_enrolled_values(tsp, ev):
    body = state(tsp, ev)
    assert set(body) == STATE_KEYS
    assert body["vin"] == ev and body["powertrain"] == "EV"
    assert body["connectivity"] == "ONLINE" and body["engineOn"] is False
    assert (body["batteryPct"], body["rangeMi"], body["fuelPct"], body["odometerMi"]) == (64, 201, None, 1234)
    assert (body["acTargetPct"], body["dcTargetPct"]) == (80, 90)
    assert (body["lat"], body["lon"]) == (33.61, -117.92)
    assert ISO.match(body["capturedAt"]), body["capturedAt"]


def test_state_of_new_ice_keeps_nulls_zeros_and_false(tsp):
    vin = new_vin("ICE")
    body = {"vin": vin, "powertrain": "ICE", "locked": False, "batteryPct": None, "rangeMi": 0, "fuelPct": 41,
            "odometerMi": 0, "lat": 40.1, "lon": -75.2, "acTargetPct": None, "dcTargetPct": None}
    assert tsp.post("/tsp/v1/enrollments", body).status == 201
    try:
        got = state(tsp, vin)
        assert got["powertrain"] == "ICE" and got["locked"] is False
        assert (got["batteryPct"], got["rangeMi"], got["fuelPct"], got["odometerMi"]) == (None, 0, 41, 0)
        assert (got["acTargetPct"], got["dcTargetPct"]) == (None, None)
    finally:
        tsp.delete(f"/tsp/v1/enrollments/{vin}")


def test_enroll_again_replaces_the_car(tsp):
    vin = new_vin("EV")
    assert tsp.post("/tsp/v1/enrollments", ev_body(vin)).status == 201
    try:
        assert tsp.post("/tsp/v1/enrollments", ev_body(vin, batteryPct=12, locked=False)).status == 201
        got = state(tsp, vin)
        assert got["batteryPct"] == 12 and got["locked"] is False
    finally:
        tsp.delete(f"/tsp/v1/enrollments/{vin}")


def test_unknown_vin_gives_404(tsp):
    vin = new_vin("EV")
    is_problem(tsp.get(f"/tsp/v1/vehicles/{vin}/state"), 404)
    is_problem(tsp.post(f"/tsp/v1/vehicles/{vin}/commands", {"type": "LOCK"}), 404)
    is_problem(tsp.put(f"/tsp/v1/vehicles/{vin}/charge-limits", {"acTargetPct": 70, "dcTargetPct": 80}), 404)


def test_unenroll_deletes_the_car(tsp):
    vin = new_vin("EV")
    assert tsp.post("/tsp/v1/enrollments", ev_body(vin)).status == 201
    assert state(tsp, vin)["vin"] == vin
    reply = tsp.delete(f"/tsp/v1/enrollments/{vin}")
    assert reply.status == 204 and reply.text == "", reply
    is_problem(tsp.get(f"/tsp/v1/vehicles/{vin}/state"), 404)
    assert tsp.delete(f"/tsp/v1/enrollments/{vin}").status == 204  # idempotent


def test_state_is_per_car(tsp, ev):
    other = new_vin("EV")
    assert tsp.post("/tsp/v1/enrollments", ev_body(other)).status == 201
    try:
        command(tsp, ev, "LOCK")
        command(tsp, other, "UNLOCK")
        assert state(tsp, ev)["locked"] is True
        assert state(tsp, other)["locked"] is False
    finally:
        tsp.delete(f"/tsp/v1/enrollments/{other}")


# ---------------------------------------------------------------- commands

def test_unlock_and_lock_change_the_state(tsp, ev):
    command(tsp, ev, "UNLOCK")
    assert state(tsp, ev)["locked"] is False
    command(tsp, ev, "LOCK")
    assert state(tsp, ev)["locked"] is True


def test_start_and_stop_change_engine_on(tsp, ev):
    command(tsp, ev, "START")
    assert state(tsp, ev)["engineOn"] is True
    command(tsp, ev, "STOP")
    assert state(tsp, ev)["engineOn"] is False


def test_other_command_types_are_accepted(tsp, ev):
    before = state(tsp, ev)
    for ctype in ("HORN_LIGHTS", "LIGHTS", "CHARGE_START", "CHARGE_STOP"):
        command(tsp, ev, ctype)
    after = state(tsp, ev)
    assert (after["locked"], after["engineOn"]) == (before["locked"], before["engineOn"])


def test_unknown_command_type_gives_400(tsp, ev):
    is_problem(tsp.post(f"/tsp/v1/vehicles/{ev}/commands", {"type": "FLY"}), 400)


def test_command_ids_are_new_for_each_command(tsp, ev):
    ids = {command(tsp, ev, "LOCK") for _ in range(3)}
    assert len(ids) == 3


def test_poll_default_pending_twice_then_succeeded(tsp, ev):
    cid = command(tsp, ev, "LOCK")
    assert poll(tsp, cid, 1)[0]["status"] == "PENDING"
    assert poll(tsp, cid, 2)[0]["status"] == "PENDING"
    assert poll(tsp, cid, 3)[0]["status"] == "SUCCEEDED"
    assert poll(tsp, cid, 4)[0]["status"] == "SUCCEEDED"


# ---------------------------------------------------------------- charge limits

def test_charge_limits_are_stored(tsp, ev):
    reply = tsp.put(f"/tsp/v1/vehicles/{ev}/charge-limits", {"acTargetPct": 65, "dcTargetPct": 85})
    assert reply.status == 200, reply
    assert reply.json() == {"acTargetPct": 65, "dcTargetPct": 85}
    got = state(tsp, ev)
    assert (got["acTargetPct"], got["dcTargetPct"]) == (65, 85)
    tsp.put(f"/tsp/v1/vehicles/{ev}/charge-limits", {"acTargetPct": 80, "dcTargetPct": 90})
    got = state(tsp, ev)
    assert (got["acTargetPct"], got["dcTargetPct"]) == (80, 90)


# ---------------------------------------------------------------- scenarios (X-Scenario)

def test_vehicle_offline(tsp, ev):
    command(tsp, ev, "LOCK")
    body = is_problem(tsp.post(f"/tsp/v1/vehicles/{ev}/commands", {"type": "UNLOCK"}, scenario="vehicle-offline"),
                      409, "VEHICLE_OFFLINE")
    assert body["code"] == "VEHICLE_OFFLINE"
    got = state(tsp, ev, scenario="vehicle-offline")
    assert got["connectivity"] == "OFFLINE" and got["vin"] == ev
    assert got["locked"] is True  # the refused command changed nothing
    assert state(tsp, ev)["connectivity"] == "ONLINE"


def test_command_fails(tsp, ev):
    command(tsp, ev, "LOCK")
    cid = command(tsp, ev, "UNLOCK", scenario="command-fails")
    assert poll(tsp, cid, 1, "command-fails")[0]["status"] == "PENDING"
    body = poll(tsp, cid, 2, "command-fails")[0]
    assert (body["status"], body.get("reason")) == ("FAILED", "DOOR_OPEN")
    assert state(tsp, ev)["locked"] is True  # a failed command changes nothing


def test_slow_vehicle(tsp, ev):
    cid = command(tsp, ev, "UNLOCK", scenario="slow-vehicle")
    for attempt in (1, 8):
        body, seconds = poll(tsp, cid, attempt, "slow-vehicle")
        assert body["status"] == "PENDING", (attempt, body)
        assert seconds >= 2.0, f"attempt {attempt} answered in {seconds:.2f} s"
    body, seconds = poll(tsp, cid, 9, "slow-vehicle")
    assert body["status"] == "SUCCEEDED" and seconds >= 2.0
    assert state(tsp, ev)["locked"] is False
    command(tsp, ev, "LOCK")


def test_vehicle_asleep(tsp, ev):
    cid = command(tsp, ev, "LOCK", scenario="vehicle-asleep")
    for attempt in (1, 2):
        body = poll(tsp, cid, attempt, "vehicle-asleep")[0]
        assert (body["status"], body.get("reason")) == ("PENDING", "WAKING"), body
    for attempt in (3, 4):
        body = poll(tsp, cid, attempt, "vehicle-asleep")[0]
        assert body["status"] == "PENDING" and body.get("reason") is None, body
    assert poll(tsp, cid, 5, "vehicle-asleep")[0]["status"] == "SUCCEEDED"


def test_command_timeout(tsp, ev):
    cid = command(tsp, ev, "UNLOCK", scenario="command-timeout")
    for attempt in (1, 3, 9, 30):
        assert poll(tsp, cid, attempt, "command-timeout")[0]["status"] == "PENDING"
    assert state(tsp, ev)["locked"] is True


def test_server_error(tsp, ev):
    is_problem(tsp.get(f"/tsp/v1/vehicles/{ev}/state", scenario="server-error"), 500)
    is_problem(tsp.post(f"/tsp/v1/vehicles/{ev}/commands", {"type": "LOCK"}, scenario="server-error"), 500)
    is_problem(tsp.put(f"/tsp/v1/vehicles/{ev}/charge-limits", {"acTargetPct": 1, "dcTargetPct": 2},
                       scenario="server-error"), 500)
    assert state(tsp, ev)["acTargetPct"] == 80


# ---------------------------------------------------------------- baseline records (virtual service only)

@pytest.mark.skipif(not expect_baseline(), reason="EXPECT_BASELINE=1 is not set")
@pytest.mark.parametrize("vin,powertrain", [("DLEV26AURA0000101", "EV"), ("DLGS25SLACE000202", "ICE")])
def test_baseline_cars(tsp, vin, powertrain):
    got = state(tsp, vin)
    assert set(got) == STATE_KEYS and got["powertrain"] == powertrain
