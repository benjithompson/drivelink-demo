"""Rate limit at the gateway. Opt-in: the burst can slow down other runs on the same environment.

Set RATE_LIMIT_BURST to a number of requests above the gateway limit, then run
    pytest -m rate_limit
"""
from __future__ import annotations

import os

import pytest

from testkit import assert_problem

BURST = int(os.environ.get("RATE_LIMIT_BURST", "0"))

pytestmark = [pytest.mark.rate_limit,
              pytest.mark.skipif(BURST <= 0, reason="set RATE_LIMIT_BURST to run the rate-limit probe")]


def test_burst_gets_429_with_retry_after(api, contract):
    limited = None
    for _ in range(BURST):
        resp = api.get("/v1/me")
        if resp.status_code == 429:
            limited = resp
            break
        assert resp.status_code == 200, resp.status_code
    assert limited is not None, f"no 429 after {BURST} requests"
    assert_problem(limited, 429, "RATE_LIMITED")
    contract.validate_response("getMe", limited)
    assert limited.headers.get("Retry-After", "").isdigit()
    assert limited.headers.get("X-Correlation-Id") == limited.request.headers["X-Correlation-Id"]
