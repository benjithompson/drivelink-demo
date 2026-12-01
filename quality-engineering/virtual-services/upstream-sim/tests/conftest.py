"""Test client. The same tests are the upstream conformance tests (ARCHITECTURE.md section 9).

- No variable set: the tests run in process against upstream-sim.
- UPSTREAM_BASE_URL=http://host:port: the tests run against a running stand-in
  (upstream-sim or a BlazeMeter virtual service). Tests marked `sim_only` are skipped.
  Set TSP_API_KEY and CRM_API_TOKEN when the stand-in checks them.
"""

from __future__ import annotations

import os
import random
import string

import httpx
import pytest

BASE_URL = os.environ.get("UPSTREAM_BASE_URL", "").rstrip("/")


def pytest_configure(config):
    config.addinivalue_line("markers", "sim_only: needs the upstream-sim test hooks (/__sim/*)")


def pytest_collection_modifyitems(config, items):
    if not BASE_URL:
        return
    skip = pytest.mark.skip(reason="UPSTREAM_BASE_URL is set: sim-only test")
    for item in items:
        if "sim_only" in item.keywords:
            item.add_marker(skip)


@pytest.fixture
def client():
    headers = {
        "X-Tsp-Api-Key": os.environ.get("TSP_API_KEY", "dev-tsp-key"),
        "Authorization": f"Bearer {os.environ.get('CRM_API_TOKEN', 'dev-crm-token')}",
    }
    if BASE_URL:
        with httpx.Client(base_url=BASE_URL, headers=headers, timeout=30) as c:
            yield c
        return
    from fastapi.testclient import TestClient

    from app.common import Settings
    from app.main import create_app

    settings = Settings()
    settings.latency_ms = 0
    settings.slow_min_ms = 1
    settings.slow_max_ms = 5
    settings.insights_slow_min_ms = 1
    settings.insights_slow_max_ms = 5
    settings.tsp_api_key = ""
    settings.crm_api_token = ""
    with TestClient(create_app(settings), headers=headers) as c:
        yield c


@pytest.fixture
def vin():
    """A fresh 17-character VIN per test, so tests do not share state."""
    tail = "".join(random.choice("ABCDEFGHJKLMNPRSTUVWXYZ23456789") for _ in range(6))
    serial = "".join(random.choice(string.digits) for _ in range(5))
    return f"DLEV26{tail}{serial}"
