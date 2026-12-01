"""Remote commands: PIN check, polling, and the new lock state (ARCHITECTURE.md sections 3 and 7.1)."""
from __future__ import annotations

import pytest

from testkit import assert_problem, assert_status, poll_command


def _wrong_pin(pin: str) -> str:
    return f"{(int(pin) + 1) % 10000:04d}"


def run_command(api, contract, vin: str, command_type: str, pin: str, scenario: str | None = None) -> dict:
    """Send a command, check the 202 answer, poll it to the end. Return the final command."""
    resp = api.send_command(vin, command_type, pin, scenario=scenario)
    assert_status(resp, 202)
    queued = contract.validate_response("sendCommand", resp)
    assert queued["type"] == command_type
    assert queued["status"] in ("QUEUED", "PENDING")
    final, history = poll_command(api, queued["commandId"], scenario=scenario)
    for body in history:
        assert body["commandId"] == queued["commandId"]
        assert body["type"] == command_type
    return final


def locked(api, vin: str) -> bool:
    resp = api.get(f"/v1/vehicles/{vin}/status")
    assert_status(resp, 200)
    return resp.json()["locked"]


def test_wrong_pin_is_403(api, contract, customer, ev):
    resp = api.send_command(ev.vin, "UNLOCK", _wrong_pin(customer.pin))
    assert_problem(resp, 403, "INVALID_PIN")
    contract.validate_response("sendCommand", resp)


def test_wrong_pin_does_not_change_the_lock_state(api, customer, ev):
    before = locked(api, ev.vin)
    resp = api.send_command(ev.vin, "LOCK" if not before else "UNLOCK", _wrong_pin(customer.pin))
    assert_problem(resp, 403, "INVALID_PIN")
    assert locked(api, ev.vin) == before


@pytest.mark.slow
def test_unlock_then_lock(api, contract, customer, ev):
    final = run_command(api, contract, ev.vin, "UNLOCK", customer.pin)
    assert final["status"] == "SUCCEEDED", final
    contract.validate_schema("Command", final)
    assert locked(api, ev.vin) is False

    final = run_command(api, contract, ev.vin, "LOCK", customer.pin)
    assert final["status"] == "SUCCEEDED", final
    assert locked(api, ev.vin) is True


@pytest.mark.slow
def test_poll_sees_pending_before_success(api, contract, customer, ice):
    """The TSP stand-in answers PENDING for attempts 1-2, then SUCCEEDED (section 7.1)."""
    resp = api.send_command(ice.vin, "LOCK", customer.pin)
    assert_status(resp, 202)
    final, history = poll_command(api, resp.json()["commandId"])
    assert final["status"] == "SUCCEEDED"
    assert [b["status"] for b in history][:2] == ["PENDING", "PENDING"], history
    assert len(history) == 3, history
