"""Wait for eventual results: command polling and event-driven data (alerts, projections)."""
from __future__ import annotations

import time
from typing import Any, Callable, TypeVar

from .http import Gateway, assert_status

T = TypeVar("T")
FINAL_COMMAND_STATES = {"SUCCEEDED", "FAILED"}


def wait_for(probe: Callable[[], T], *, timeout_s: float, interval_s: float = 0.5,
             what: str = "condition") -> T:
    """Call probe() until it returns a truthy value. Raise AssertionError at the timeout."""
    deadline = time.monotonic() + timeout_s
    last: Any = None
    while True:
        last = probe()
        if last:
            return last
        if time.monotonic() >= deadline:
            raise AssertionError(f"timeout after {timeout_s:g} s waiting for {what}; last value: {last!r}")
        time.sleep(interval_s)


def poll_command(api: Gateway, command_id: str, *, scenario: str | None = None,
                 timeout_s: float = 45.0, interval_s: float = 1.0) -> tuple[dict, list[dict]]:
    """Poll GET /v1/commands/{id} until SUCCEEDED or FAILED. Return (final body, all bodies).

    The server counts the polls (ARCHITECTURE.md section 3). The client still sends
    X-Poll-Attempt, because the contract marks it as required.
    """
    history: list[dict] = []
    deadline = time.monotonic() + timeout_s
    attempt = 0
    while True:
        attempt += 1
        resp = api.get(f"/v1/commands/{command_id}", scenario=scenario,
                       headers={"X-Poll-Attempt": str(attempt)})
        assert_status(resp, 200)
        body = resp.json()
        history.append(body)
        if body.get("status") in FINAL_COMMAND_STATES:
            return body, history
        if time.monotonic() >= deadline:
            states = [b.get("status") for b in history]
            raise AssertionError(f"command {command_id} not final after {timeout_s:g} s: {states}")
        time.sleep(interval_s)
