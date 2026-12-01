"""A small HTTP client for the gateway. Each request gets a new X-Correlation-Id."""
from __future__ import annotations

import uuid
from typing import Any

import requests

CLIENT_VERSION = "qe-api-tests/1.0"


class Gateway:
    """Calls one environment through the gateway. Optionally with a bearer token."""

    def __init__(self, base_url: str, token: str | None = None, timeout_s: float = 20.0,
                 session: requests.Session | None = None):
        self.base_url = base_url.rstrip("/")
        self.token = token
        self.timeout_s = timeout_s
        self.session = session or requests.Session()

    def with_token(self, token: str | None) -> "Gateway":
        """A client for another user. It does not share cookies or the token."""
        return Gateway(self.base_url, token=token, timeout_s=self.timeout_s)

    def request(self, method: str, path: str, *, scenario: str | None = None,
                headers: dict[str, str] | None = None, auth: bool = True, **kwargs: Any) -> requests.Response:
        h = {
            "Accept": "application/json, application/problem+json",
            "X-Client-Version": CLIENT_VERSION,
            "X-Correlation-Id": str(uuid.uuid4()),
        }
        if auth and self.token:
            h["Authorization"] = f"Bearer {self.token}"
        if scenario:
            h["X-Scenario"] = scenario
        h.update(headers or {})
        kwargs.setdefault("timeout", self.timeout_s)
        return self.session.request(method, f"{self.base_url}{path}", headers=h, **kwargs)

    def get(self, path: str, **kw: Any) -> requests.Response:
        return self.request("GET", path, **kw)

    def post(self, path: str, **kw: Any) -> requests.Response:
        return self.request("POST", path, **kw)

    def put(self, path: str, **kw: Any) -> requests.Response:
        return self.request("PUT", path, **kw)

    def delete(self, path: str, **kw: Any) -> requests.Response:
        return self.request("DELETE", path, **kw)

    # ---- the public API calls that many tests use -----------------------------------
    def sign_in(self, email: str, password: str, **kw: Any) -> requests.Response:
        return self.post("/v1/auth/token", json={"email": email, "password": password}, auth=False, **kw)

    def signed_in(self, email: str, password: str) -> "Gateway":
        """Sign in and return a client with the access token. Fails the test on an error."""
        resp = self.sign_in(email, password)
        assert_status(resp, 200)
        return self.with_token(resp.json()["accessToken"])

    def send_command(self, vin: str, command_type: str, pin: str, **kw: Any) -> requests.Response:
        return self.post(f"/v1/vehicles/{vin}/commands", json={"type": command_type, "pin": pin}, **kw)


def describe(resp: requests.Response) -> str:
    """One line for an assertion message. It never contains the request headers."""
    req = resp.request
    path = req.path_url if req is not None else "?"
    corr = resp.headers.get("X-Correlation-Id") or (req.headers.get("X-Correlation-Id") if req is not None else None)
    body = resp.text[:400].replace("\n", " ")
    return f"{req.method if req is not None else '?'} {path} -> {resp.status_code} (correlationId={corr}) {body}"


def assert_status(resp: requests.Response, *expected: int) -> None:
    assert resp.status_code in expected, f"expected {' or '.join(map(str, expected))}: {describe(resp)}"


def assert_problem(resp: requests.Response, status: int, code: str | None = None) -> dict:
    """Check an RFC 9457 problem answer (ARCHITECTURE.md section 2). Return the body."""
    assert_status(resp, status)
    content_type = resp.headers.get("Content-Type", "")
    assert content_type.startswith("application/problem+json"), (
        f"problem content type expected, got {content_type!r}: {describe(resp)}")
    body = resp.json()
    assert body.get("status") == status, f"problem.status is {body.get('status')}: {describe(resp)}"
    if code is not None:
        assert body.get("code") == code, f"problem.code {code} expected: {describe(resp)}"
    return body
