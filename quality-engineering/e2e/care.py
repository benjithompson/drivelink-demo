"""Client of the Care Console API (care-bff, gateway path /care/api).

ARCHITECTURE.md section 4 names the endpoints but not the exact body of the Customer 360
answer. The accessors below accept small layout differences and fail with a clear message
when a part of the answer is an error slot ({"error": "..."}).
"""
from __future__ import annotations

import os
import uuid
from typing import Any

import requests

from testkit import assert_status, describe

# Time for events between services (alerts, projections). ARCHITECTURE.md section 5.
EVENT_TIMEOUT_S = float(os.environ.get("E2E_EVENT_TIMEOUT_S", "10"))


class CareConsole:
    def __init__(self, gateway_url: str, timeout_s: float = 20.0):
        self.base = gateway_url.rstrip("/") + "/care/api"
        self.session = requests.Session()
        self.timeout_s = timeout_s

    def _call(self, method: str, path: str, **kw: Any) -> requests.Response:
        headers = {"Accept": "application/json", "X-Correlation-Id": str(uuid.uuid4()),
                   **kw.pop("headers", {})}
        return self.session.request(method, self.base + path, headers=headers,
                                    timeout=kw.pop("timeout", self.timeout_s), **kw)

    def sign_in(self, email: str, password: str) -> requests.Response:
        resp = self._call("POST", "/session", json={"email": email, "password": password})
        # The session cookie can carry the Secure flag. A local environment uses http, so the
        # test client clears the flag to keep the cookie. Browsers are not affected.
        for cookie in self.session.cookies:
            cookie.secure = False
        return resp

    def search(self, q: str) -> requests.Response:
        return self._call("GET", "/customers", params={"q": q})

    def customer(self, user_id: str) -> requests.Response:
        return self._call("GET", f"/customers/{user_id}")

    def command(self, vin: str, command_type: str) -> requests.Response:
        return self._call("POST", f"/vehicles/{vin}/commands", json={"type": command_type})

    def book_service(self, vin: str, body: dict) -> requests.Response:
        return self._call("POST", f"/vehicles/{vin}/service-requests", json=body)

    def customer_360(self, user_id: str) -> dict:
        resp = self.customer(user_id)
        assert_status(resp, 200)
        return resp.json()


# ---- accessors for the Customer 360 answer -----------------------------------------------
def slot(obj: dict, *names: str) -> Any:
    """The first present part. An error slot fails the test with its message."""
    for name in names:
        if name in obj:
            value = obj[name]
            if isinstance(value, dict) and set(value) == {"error"}:
                raise AssertionError(f"Customer 360 part {name!r} failed: {value['error']}")
            return value
    raise AssertionError(f"Customer 360 has none of {names}; keys: {sorted(obj)}")


def vehicle_360(c360: dict, vin: str) -> dict:
    for item in slot(c360, "vehicles"):
        flat = dict(item.get("vehicle", {}), **item) if isinstance(item.get("vehicle"), dict) else item
        if flat.get("vin") == vin:
            return flat
    raise AssertionError(f"Customer 360 has no vehicle {vin}")


def live_status(vehicle: dict) -> dict:
    return slot(vehicle, "status", "liveStatus")


def service_requests(vehicle: dict) -> list[dict]:
    return slot(vehicle, "serviceRequests", "service_requests")


def alerts(c360: dict) -> list[dict]:
    return slot(c360, "alerts")


def search_hits(resp: requests.Response) -> list[dict]:
    assert_status(resp, 200)
    body = resp.json()
    if isinstance(body, list):
        return body
    for key in ("customers", "results", "items"):
        if isinstance(body.get(key), list):
            return body[key]
    raise AssertionError(f"unknown search answer: {describe(resp)}")
