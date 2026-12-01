"""Alerts come from events (ARCHITECTURE.md section 4, notification-service). They are eventual:
the tests poll the alert list for up to ALERT_TIMEOUT_S seconds.
"""
from __future__ import annotations

import datetime as dt

import pytest

from testkit import assert_problem, assert_status, poll_command, wait_for

ALERT_TIMEOUT_S = 10

pytestmark = pytest.mark.slow


def _alerts(api, vin: str) -> list[dict]:
    resp = api.get("/v1/alerts", params={"vin": vin})
    assert_status(resp, 200)
    return resp.json()


def _wait_for_alert(api, vin: str, alert_type: str, not_ids: set[str], extra=lambda a: True) -> dict:
    def probe():
        return next((a for a in _alerts(api, vin)
                     if a["type"] == alert_type and a["id"] not in not_ids and extra(a)), None)
    return wait_for(probe, timeout_s=ALERT_TIMEOUT_S, interval_s=0.5, what=f"a new {alert_type} alert on {vin}")


def _command(api, vin, command_type, pin, scenario=None) -> dict:
    resp = api.send_command(vin, command_type, pin, scenario=scenario)
    assert_status(resp, 202)
    final, _ = poll_command(api, resp.json()["commandId"], scenario=scenario)
    return final


def test_unlock_makes_a_door_unlocked_alert_and_mark_read(api, contract, customer, ev):
    before = {a["id"] for a in _alerts(api, ev.vin)}
    assert _command(api, ev.vin, "UNLOCK", customer.pin)["status"] == "SUCCEEDED"
    try:
        alert = _wait_for_alert(api, ev.vin, "DOOR_UNLOCKED", before)
        contract.validate_schema("Alert", alert)
        assert alert["severity"] == "INFO"
        assert alert["title"] == "Vehicle unlocked"
        if ev.nickname:
            assert alert["body"] == f"{ev.nickname} was unlocked."
        assert alert["read"] is False
        assert alert.get("vin") == ev.vin

        resp = api.post(f"/v1/alerts/{alert['id']}/read")
        assert_status(resp, 204)
        contract.validate_response("markAlertRead", resp)
        again = next(a for a in _alerts(api, ev.vin) if a["id"] == alert["id"])
        assert again["read"] is True
    finally:
        _command(api, ev.vin, "LOCK", customer.pin)


def test_failed_command_makes_a_door_open_alert(api, contract, customer, ice):
    before = {a["id"] for a in _alerts(api, ice.vin)}
    final = _command(api, ice.vin, "LOCK", customer.pin, scenario="command-fails")
    assert (final["status"], final.get("reason")) == ("FAILED", "DOOR_OPEN")
    alert = _wait_for_alert(api, ice.vin, "DOOR_OPEN", before)
    contract.validate_schema("Alert", alert)
    assert alert["severity"] == "WARN"


def test_confirmed_service_request_makes_a_service_alert(api, contract, ice):
    before = {a["id"] for a in _alerts(api, ice.vin)}
    date = (dt.date.today() + dt.timedelta(days=10)).isoformat()
    resp = api.post(f"/v1/vehicles/{ice.vin}/service-requests",
                    json={"serviceCenterId": "sc-204", "preferredDate": date, "notes": "qe-api-tests alert"})
    assert_status(resp, 201)
    assert resp.json()["status"] == "CONFIRMED"
    alert = _wait_for_alert(api, ice.vin, "SERVICE_DUE", before,
                            extra=lambda a: a["title"] == "Service appointment confirmed")
    contract.validate_schema("Alert", alert)
    assert "Harborview Auto Service" in alert["body"]


def test_mark_read_of_an_unknown_alert_is_404(api, contract):
    resp = api.post("/v1/alerts/alr-does-not-exist/read")
    assert_problem(resp, 404, "NOT_FOUND")
    contract.validate_response("markAlertRead", resp)


def test_mark_read_of_another_customers_alert_is_404(api, other_api, other_customer):
    """Make an alert for the other customer, then try to mark it read as the pack customer."""
    vin = other_customer.vehicle("EV").vin
    before = {a["id"] for a in _alerts(other_api, vin)}
    assert _command(other_api, vin, "UNLOCK", other_customer.pin)["status"] == "SUCCEEDED"
    alert = _wait_for_alert(other_api, vin, "DOOR_UNLOCKED", before)
    assert_problem(api.post(f"/v1/alerts/{alert['id']}/read"), 404, "NOT_FOUND")
    still_unread = next(a for a in _alerts(other_api, vin) if a["id"] == alert["id"])
    assert still_unread["read"] is False
