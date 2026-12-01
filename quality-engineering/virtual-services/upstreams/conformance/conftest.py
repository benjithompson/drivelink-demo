"""Upstream conformance suite (ARCHITECTURE.md section 7) for any implementation of the TSP, CRM and DMS contracts.

Environment:
  TSP_BASE_URL, CRM_BASE_URL, DMS_BASE_URL   base URL of each upstream; a suite is skipped when its URL is absent
  TSP_API_KEY, CRM_API_TOKEN                 sent as X-Tsp-Api-Key and Authorization: Bearer (defaults: test values)
  EXPECT_BASELINE=1                              also check the baseline records (the two baseline cars, contact C-usr-1001).
                                             The BlazeMeter virtual services have them; upstream-sim starts empty.
  CONFORMANCE_TIMEOUT                        seconds for one request (default 45)

Every run uses new random VINs and contact ids, so the suite can run again and again against the same instance.
Standard library only (urllib).
"""
import json
import os
import random
import string
import time
import urllib.error
import urllib.request
import uuid

import pytest

TIMEOUT = float(os.environ.get("CONFORMANCE_TIMEOUT", "45"))
PACK_CHARS = "23456789abcdefghjkmnpqrstuvwxyz"


class Reply:
    def __init__(self, status, headers, text, seconds):
        self.status, self.headers, self.text, self.seconds = status, headers, text, seconds

    def json(self):
        return json.loads(self.text)

    def header(self, name):
        return self.headers.get(name.lower(), "")

    def __repr__(self):
        return f"<Reply {self.status} {self.text[:300]!r}>"


class Client:
    """A small HTTP client for one base URL. One retry on a network error or timeout."""

    def __init__(self, base, headers):
        self.base = base.rstrip("/")
        self.headers = headers

    def request(self, method, path, json_body=None, data=None, headers=None, scenario=None):
        h = dict(self.headers)
        if json_body is not None:
            data = json.dumps(json_body).encode()
            h["Content-Type"] = "application/json"
        elif isinstance(data, str):
            data = data.encode()
        h["X-Correlation-Id"] = f"conf-{uuid.uuid4()}"
        if scenario:
            h["X-Scenario"] = scenario
        h.update(headers or {})
        for attempt in (1, 2):
            req = urllib.request.Request(self.base + path, data=data, method=method, headers=h)
            start = time.monotonic()
            try:
                with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
                    body = resp.read().decode()
                    return Reply(resp.status, {k.lower(): v for k, v in resp.headers.items()}, body,
                                 time.monotonic() - start)
            except urllib.error.HTTPError as e:
                return Reply(e.code, {k.lower(): v for k, v in e.headers.items()}, e.read().decode(),
                             time.monotonic() - start)
            except (urllib.error.URLError, TimeoutError, ConnectionError):
                if attempt == 2:
                    raise

    def get(self, path, **kw):
        return self.request("GET", path, **kw)

    def post(self, path, body=None, **kw):
        return self.request("POST", path, json_body=body, **kw)

    def put(self, path, body=None, **kw):
        return self.request("PUT", path, json_body=body, **kw)

    def delete(self, path, **kw):
        return self.request("DELETE", path, **kw)


def _client(var, headers):
    base = os.environ.get(var)
    if not base:
        pytest.skip(f"{var} is not set")
    return Client(base, headers)


@pytest.fixture(scope="session")
def tsp():
    return _client("TSP_BASE_URL", {"X-Tsp-Api-Key": os.environ.get("TSP_API_KEY", "conformance-key")})


@pytest.fixture(scope="session")
def crm():
    return _client("CRM_BASE_URL", {"Authorization": "Bearer " + os.environ.get("CRM_API_TOKEN", "conformance-token")})


@pytest.fixture(scope="session")
def dms():
    return _client("DMS_BASE_URL", {})


def expect_baseline():
    return os.environ.get("EXPECT_BASELINE") == "1"


def new_vin(powertrain="EV"):
    """A VIN in the data pack format: DL + EV|GS + 26 + 6 pack characters + 5-digit serial (17 characters)."""
    pack = "".join(random.choice(PACK_CHARS) for _ in range(6)).upper()
    return f"DL{'EV' if powertrain == 'EV' else 'GS'}26{pack}{random.randint(0, 99999):05d}"


def new_user_id():
    return f"usr-{uuid.uuid4()}"


def is_problem(reply, status, code=None):
    assert reply.status == status, reply
    assert reply.header("content-type").startswith("application/problem+json"), reply.headers
    body = reply.json()
    assert body["status"] == status
    if code:
        assert body["code"] == code, body
    return body


ALNUM = set(string.ascii_lowercase + string.ascii_uppercase + string.digits)
