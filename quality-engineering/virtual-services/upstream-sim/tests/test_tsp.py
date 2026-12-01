import pytest

from app.tsp import poll_result


def enroll(client, vin, powertrain="EV", **extra):
    body = {"vin": vin, "powertrain": powertrain, "locked": True, "batteryPct": 72, "rangeMi": 226,
            "odometerMi": 18452, "lat": 33.6189, "lon": -117.9298, "acTargetPct": 80, "dcTargetPct": 90}
    body.update(extra)
    r = client.post("/tsp/v1/enrollments", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def command(client, vin, ctype, scenario=None):
    headers = {"X-Scenario": scenario} if scenario else {}
    return client.post(f"/tsp/v1/vehicles/{vin}/commands", json={"type": ctype}, headers=headers)


def poll(client, command_id, attempt, scenario=None):
    headers = {"X-Poll-Attempt": str(attempt)}
    if scenario:
        headers["X-Scenario"] = scenario
    r = client.get(f"/tsp/v1/commands/{command_id}", headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


def test_enroll_and_state(client, vin):
    assert enroll(client, vin) == {"vin": vin, "enrollmentId": f"enr-{vin}", "status": "ACTIVE"}
    r = client.get(f"/tsp/v1/vehicles/{vin}/state")
    assert r.status_code == 200
    state = r.json()
    for key in ("vin", "powertrain", "locked", "engineOn", "connectivity", "batteryPct", "rangeMi", "fuelPct",
                "odometerMi", "acTargetPct", "dcTargetPct", "lat", "lon", "capturedAt"):
        assert key in state
    assert state["locked"] is True and state["engineOn"] is False
    assert state["connectivity"] == "ONLINE"
    assert state["batteryPct"] == 72 and state["odometerMi"] == 18452


def test_unknown_vin_state_is_404(client):
    assert client.get("/tsp/v1/vehicles/DLEV26ZZZZZZ99999/state").status_code == 404


def test_unlock_flow_default(client, vin):
    enroll(client, vin)
    r = command(client, vin, "UNLOCK")
    assert r.status_code == 202
    body = r.json()
    assert body["status"] == "QUEUED" and body["type"] == "UNLOCK" and body["vin"] == vin
    assert body["tspCommandId"].startswith("tsp-")
    cid = body["tspCommandId"]
    assert poll(client, cid, 1)["status"] == "PENDING"
    assert poll(client, cid, 2)["status"] == "PENDING"
    assert poll(client, cid, 3) == {"tspCommandId": cid, "status": "SUCCEEDED"}
    assert client.get(f"/tsp/v1/vehicles/{vin}/state").json()["locked"] is False


def test_start_stop_engine(client, vin):
    enroll(client, vin)
    command(client, vin, "START")
    assert client.get(f"/tsp/v1/vehicles/{vin}/state").json()["engineOn"] is True
    command(client, vin, "STOP")
    assert client.get(f"/tsp/v1/vehicles/{vin}/state").json()["engineOn"] is False


def test_vehicle_offline(client, vin):
    enroll(client, vin)
    r = command(client, vin, "LOCK", "vehicle-offline")
    assert r.status_code == 409
    assert r.json()["code"] == "VEHICLE_OFFLINE"
    state = client.get(f"/tsp/v1/vehicles/{vin}/state", headers={"X-Scenario": "vehicle-offline"}).json()
    assert state["connectivity"] == "OFFLINE"


def test_command_fails(client, vin):
    enroll(client, vin, locked=False)
    cid = command(client, vin, "LOCK", "command-fails").json()["tspCommandId"]
    assert poll(client, cid, 1, "command-fails")["status"] == "PENDING"
    assert poll(client, cid, 2, "command-fails") == {"tspCommandId": cid, "status": "FAILED", "reason": "DOOR_OPEN"}
    assert client.get(f"/tsp/v1/vehicles/{vin}/state").json()["locked"] is False


def test_scenario_from_command_applies_to_poll_without_header(client, vin):
    enroll(client, vin)
    cid = command(client, vin, "LOCK", "command-fails").json()["tspCommandId"]
    assert poll(client, cid, 2)["status"] == "FAILED"


def test_slow_vehicle(client, vin):
    enroll(client, vin)
    cid = command(client, vin, "LOCK", "slow-vehicle").json()["tspCommandId"]
    for attempt in (1, 8):
        assert poll(client, cid, attempt, "slow-vehicle")["status"] == "PENDING"
    assert poll(client, cid, 9, "slow-vehicle")["status"] == "SUCCEEDED"


def test_vehicle_asleep(client, vin):
    enroll(client, vin)
    cid = command(client, vin, "UNLOCK", "vehicle-asleep").json()["tspCommandId"]
    assert poll(client, cid, 1, "vehicle-asleep") == {"tspCommandId": cid, "status": "PENDING", "reason": "WAKING"}
    assert poll(client, cid, 2, "vehicle-asleep")["reason"] == "WAKING"
    assert poll(client, cid, 3, "vehicle-asleep") == {"tspCommandId": cid, "status": "PENDING"}
    assert poll(client, cid, 4, "vehicle-asleep")["status"] == "PENDING"
    assert poll(client, cid, 5, "vehicle-asleep")["status"] == "SUCCEEDED"


def test_command_timeout(client, vin):
    enroll(client, vin)
    cid = command(client, vin, "UNLOCK", "command-timeout").json()["tspCommandId"]
    for attempt in (1, 5, 30):
        assert poll(client, cid, attempt, "command-timeout")["status"] == "PENDING"


def test_server_error(client, vin):
    enroll(client, vin)
    r = client.get(f"/tsp/v1/vehicles/{vin}/state", headers={"X-Scenario": "server-error"})
    assert r.status_code == 500


def test_charge_limits(client, vin):
    enroll(client, vin)
    r = client.put(f"/tsp/v1/vehicles/{vin}/charge-limits", json={"acTargetPct": 85, "dcTargetPct": 95})
    assert r.status_code == 200 and r.json() == {"acTargetPct": 85, "dcTargetPct": 95}
    state = client.get(f"/tsp/v1/vehicles/{vin}/state").json()
    assert (state["acTargetPct"], state["dcTargetPct"]) == (85, 95)


def test_unenroll(client, vin):
    enroll(client, vin)
    assert client.delete(f"/tsp/v1/enrollments/{vin}").status_code == 204
    assert client.get(f"/tsp/v1/vehicles/{vin}/state").status_code == 404
    assert client.delete(f"/tsp/v1/enrollments/{vin}").status_code == 204


def test_bad_enrollment_is_400(client):
    assert client.post("/tsp/v1/enrollments", json={"vin": "short", "powertrain": "EV"}).status_code == 400


@pytest.mark.parametrize("scn,attempt,expected", [
    ("", 1, ("PENDING", None)), ("", 3, ("SUCCEEDED", None)),
    ("command-fails", 1, ("PENDING", None)), ("command-fails", 2, ("FAILED", "DOOR_OPEN")),
    ("slow-vehicle", 8, ("PENDING", None)), ("slow-vehicle", 9, ("SUCCEEDED", None)),
    ("vehicle-asleep", 2, ("PENDING", "WAKING")), ("vehicle-asleep", 4, ("PENDING", None)),
    ("vehicle-asleep", 5, ("SUCCEEDED", None)), ("command-timeout", 99, ("PENDING", None)),
])
def test_poll_table(scn, attempt, expected):
    assert poll_result(scn, attempt) == expected
