"""Fixtures of the DriveLink API tests.

Data pack lifecycle: each pytest process (each xdist worker) makes its own packs on first
use and deletes them at the end of the session, also when a test fails. No test uses the
baseline pack. Thus several runs, and several workers of one run, can run at the same time.
"""
from __future__ import annotations

import pytest
import requests

from testkit import Contract, Customer, Gateway, Pack, TestDataService, Vehicle, load_contract, settings


def pytest_report_header(config):
    return [f"gateway: {settings.gateway_url}", f"contract: {settings.contract_path}",
            f"pack label: qe-api-tests {settings.run_label}"]


@pytest.fixture(scope="session")
def contract() -> Contract:
    return load_contract(settings.contract_path)


@pytest.fixture(scope="session")
def gateway() -> Gateway:
    """A client with no token."""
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
    if resp.status_code == 403:
        pytest.fail("test-data-service refused the key (403). Set TEST_DATA_KEY.", pytrace=False)
    if resp.status_code != 200:
        pytest.fail(f"GET /qe/test-data/v1/templates answered {resp.status_code}", pytrace=False)
    return service


def _pack(tdm: TestDataService, template: str, purpose: str, **options):
    return tdm.pack(template, label=f"qe-api-tests {settings.run_label} {purpose}",
                    keep=settings.keep_packs, ttlMinutes=settings.pack_ttl_minutes,
                    wait_timeout_s=settings.pack_timeout_s, **options)


TRIPS_PER_VEHICLE = 5


@pytest.fixture(scope="session")
def trips_per_vehicle() -> int:
    return TRIPS_PER_VEHICLE


@pytest.fixture(scope="session")
def household(tdm) -> Pack:
    """The main pack: one customer with one EV and one ICE car."""
    with _pack(tdm, "two-car-household", "household", tripsPerVehicle=TRIPS_PER_VEHICLE) as pack:
        assert len(pack.customers) == 1, f"two-car-household must have 1 customer: {pack}"
        yield pack


@pytest.fixture(scope="session")
def other_household(tdm) -> Pack:
    """A second pack (another customer), for the ownership tests."""
    with _pack(tdm, "ev-owner", "other-customer") as pack:
        yield pack


@pytest.fixture(scope="session")
def customer(household) -> Customer:
    return household.customers[0]


@pytest.fixture(scope="session")
def ev(customer) -> Vehicle:
    return customer.vehicle("EV")


@pytest.fixture(scope="session")
def ice(customer) -> Vehicle:
    return customer.vehicle("ICE")


@pytest.fixture(scope="session")
def tokens(gateway, customer) -> dict:
    resp = gateway.sign_in(customer.email, customer.password)
    assert resp.status_code == 200, f"sign-in of the pack customer failed: {resp.status_code} {resp.text[:300]}"
    return resp.json()


@pytest.fixture(scope="session")
def api(gateway, tokens) -> Gateway:
    """A client signed in as the pack customer."""
    return gateway.with_token(tokens["accessToken"])


@pytest.fixture(scope="session")
def other_customer(other_household) -> Customer:
    return other_household.customers[0]


@pytest.fixture(scope="session")
def other_api(gateway, other_customer) -> Gateway:
    return gateway.signed_in(other_customer.email, other_customer.password)
