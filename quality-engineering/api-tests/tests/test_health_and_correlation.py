"""Gateway health and the X-Correlation-Id rule (ARCHITECTURE.md section 2)."""
from __future__ import annotations

import uuid

from testkit import assert_problem, assert_status


def test_health_is_up(gateway, contract):
    resp = gateway.get("/v1/health")
    assert_status(resp, 200)
    body = contract.validate_response("getHealth", resp)
    assert body["status"] == "UP"


def test_health_needs_no_token(gateway):
    assert_status(gateway.get("/v1/health", auth=False), 200)


def test_correlation_id_is_echoed_on_success(gateway):
    corr = str(uuid.uuid4())
    resp = gateway.get("/v1/health", headers={"X-Correlation-Id": corr})
    assert_status(resp, 200)
    assert resp.headers.get("X-Correlation-Id") == corr


def test_correlation_id_is_made_when_absent(gateway):
    # requests sends no header when the value is None.
    resp = gateway.get("/v1/health", headers={"X-Correlation-Id": None})
    assert_status(resp, 200)
    assert resp.headers.get("X-Correlation-Id"), "the gateway or the service must make a correlation id"


def test_correlation_id_is_in_the_problem_body(gateway):
    corr = str(uuid.uuid4())
    resp = gateway.get("/v1/me", auth=False, headers={"X-Correlation-Id": corr})
    assert_problem(resp, 401)
    assert resp.headers.get("X-Correlation-Id") == corr


def test_correlation_id_reaches_the_owner_service(api, ev):
    corr = str(uuid.uuid4())
    resp = api.get(f"/v1/vehicles/{ev.vin}/status", headers={"X-Correlation-Id": corr})
    assert_status(resp, 200)
    assert resp.headers.get("X-Correlation-Id") == corr


def test_correlation_id_in_a_service_problem(api, contract):
    corr = str(uuid.uuid4())
    resp = api.get("/v1/vehicles/DLEV26ZZZZZZ99999/status", headers={"X-Correlation-Id": corr})
    body = assert_problem(resp, 404, "NOT_FOUND")
    contract.validate_response("getVehicleStatus", resp)
    assert resp.headers.get("X-Correlation-Id") == corr
    assert body.get("correlationId") == corr
