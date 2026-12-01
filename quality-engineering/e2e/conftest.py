"""Fixtures of the DriveLink end-to-end data-flow tests.

Data pack lifecycle:
- One `agent` pack per pytest process (session scope): the Care Console sign-in.
- One new customer pack per test (function scope), deleted after the test, also on failure.
  The teardown test deletes its own pack and checks the result.
No test uses the baseline pack.
"""
from __future__ import annotations

import os

import pytest
import requests

from care import CareConsole
from testkit import Gateway, TestDataService, load_contract, settings


def pytest_report_header(config):
    audit = os.environ.get("VEHICLE_SERVICE_URL") or "not set (audit tests skip)"
    return [f"gateway: {settings.gateway_url}", f"vehicle-service (audit): {audit}"]


@pytest.fixture(scope="session")
def contract():
    return load_contract(settings.contract_path)


@pytest.fixture(scope="session")
def gateway() -> Gateway:
    return Gateway(settings.gateway_url, timeout_s=settings.request_timeout_s)


@pytest.fixture(scope="session")
def tdm() -> TestDataService:
    service = TestDataService(settings.gateway_url, settings.test_data_key, settings.request_timeout_s)
    try:
        resp = service.templates()
    except requests.RequestException as exc:
        resp, error = None, exc
    if resp is None:
        pytest.fail(f"test-data-service is not reachable through {settings.gateway_url}: {error}", pytrace=False)
    if resp.status_code != 200:
        pytest.fail(f"GET /qe/test-data/v1/templates answered {resp.status_code}. Check TEST_DATA_KEY.",
                    pytrace=False)
    return service


@pytest.fixture(scope="session")
def make_pack(tdm):
    """A factory: make_pack(template, purpose, **options) -> context manager that deletes the pack."""
    def factory(template: str, purpose: str, **options):
        return tdm.pack(template, label=f"qe-e2e {settings.run_label} {purpose}", keep=settings.keep_packs,
                        ttlMinutes=settings.pack_ttl_minutes, wait_timeout_s=settings.pack_timeout_s, **options)
    return factory


@pytest.fixture(scope="session")
def agent_pack(make_pack):
    with make_pack("agent", "agent") as pack:
        assert pack.agents, f"the agent pack has no AGENT user: {pack}"
        yield pack


@pytest.fixture(scope="session")
def care(agent_pack) -> CareConsole:
    agent = agent_pack.agents[0]
    console = CareConsole(settings.gateway_url, settings.request_timeout_s)
    resp = console.sign_in(agent.email, agent.password)
    assert resp.status_code in (200, 201, 204), f"agent sign-in failed: {resp.status_code} {resp.text[:300]}"
    return console


@pytest.fixture
def ev_owner(make_pack, request):
    """A new ev-owner pack for one test."""
    with make_pack("ev-owner", request.node.name[:40]) as pack:
        yield pack


@pytest.fixture
def vehicle_audit():
    """Read GET /internal/vehicles/{vin}/commands on vehicle-service. The gateway does not route
    /internal, so the tests need a direct URL: inside the environment network
    (http://vehicle-service:8080) or the port of the debug overlay compose.debug.yml."""
    base = os.environ.get("VEHICLE_SERVICE_URL", "").rstrip("/")
    if not base:
        pytest.skip("set VEHICLE_SERVICE_URL to read the vehicle command audit")

    def read(vin: str, limit: int = 20) -> list[dict]:
        resp = requests.get(f"{base}/internal/vehicles/{vin}/commands", params={"limit": limit},
                            headers={"X-Caller": "qe-e2e-tests", "Accept": "application/json"},
                            timeout=settings.request_timeout_s)
        assert resp.status_code == 200, f"audit read failed: {resp.status_code} {resp.text[:300]}"
        body = resp.json()
        return body if isinstance(body, list) else body.get("commands", body.get("items", []))
    return read
