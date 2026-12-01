"""Flow (c): teardown removes every record of a data pack in every service and upstream.

After DELETE /qe/test-data/v1/packs/{id}, the consistency check must show 0 records for each
service, and the pack customer cannot sign in.
"""
from __future__ import annotations

import json
import os
from typing import Any

import pytest
import requests

from care import EVENT_TIMEOUT_S, search_hits
from testkit import assert_problem, assert_status, poll_command, settings

pytestmark = pytest.mark.slow


def actual_counts(body: Any, path: str = "") -> dict[str, int]:
    """Collect every number under an "actual" key of the consistency answer, by path."""
    found: dict[str, int] = {}
    if isinstance(body, dict):
        for key, value in body.items():
            here = f"{path}/{key}" if path else key
            if key == "actual":
                found.update(_numbers(value, here))
            else:
                found.update(actual_counts(value, here))
    elif isinstance(body, list):
        for i, item in enumerate(body):
            name = item.get("service", str(i)) if isinstance(item, dict) else str(i)
            found.update(actual_counts(item, f"{path}/{name}"))
    return found


def _numbers(value: Any, path: str) -> dict[str, int]:
    if isinstance(value, bool):
        return {}
    if isinstance(value, (int, float)):
        return {path: value}
    if isinstance(value, dict):
        out: dict[str, int] = {}
        for k, v in value.items():
            out.update(_numbers(v, f"{path}/{k}"))
        return out
    return {}


def per_service_counts(pack_id: str) -> dict[str, int] | None:
    """Fallback: the test data hooks of each service (SERVICE_URLS='{"identity":"http://..."}')."""
    raw = os.environ.get("SERVICE_URLS")
    if not raw:
        return None
    counts: dict[str, int] = {}
    for name, base in json.loads(raw).items():
        resp = requests.get(f"{base.rstrip('/')}/internal/test-data/packs/{pack_id}",
                            headers={"X-Test-Data-Key": settings.test_data_key, "X-Caller": "qe-e2e-tests"},
                            timeout=settings.request_timeout_s)
        assert resp.status_code == 200, f"{name}: {resp.status_code} {resp.text[:200]}"
        counts.update(_numbers(resp.json().get("counts", {}), name))
    return counts


def test_teardown_removes_every_record(tdm, gateway, care):
    pack = tdm.create("ev-owner", label=f"qe-e2e {settings.run_label} teardown",
                      ttlMinutes=settings.pack_ttl_minutes, wait_timeout_s=settings.pack_timeout_s)
    deleted = False
    try:
        customer = pack.customers[0]
        vin = customer.vehicles[0].vin
        api = gateway.signed_in(customer.email, customer.password)

        # Make derived records too: a command (audit row, alert) and a service request.
        resp = api.send_command(vin, "UNLOCK", customer.pin)
        assert_status(resp, 202)
        assert poll_command(api, resp.json()["commandId"])[0]["status"] == "SUCCEEDED"
        assert_status(api.post(f"/v1/vehicles/{vin}/service-requests",
                               json={"serviceCenterId": "sc-204", "preferredDate": "2030-03-04"}), 201)

        before = tdm.consistency(pack.pack_id)
        assert_status(before, 200)
        assert any(n > 0 for n in actual_counts(before.json()).values()), before.text[:500]

        resp = tdm.delete(pack.pack_id)
        assert_status(resp, 200, 202, 204)
        deleted = True
        assert tdm.wait_deleted(pack.pack_id, timeout_s=max(EVENT_TIMEOUT_S, 60)) in ("DELETED", "NOT_FOUND")

        after = tdm.consistency(pack.pack_id)
        if after.status_code == 200:
            services = after.json().get("services", {})
            failed = {name: r.get("error") for name, r in services.items() if isinstance(r, dict) and r.get("error")}
            assert not failed, f"the consistency check could not read some services: {failed}"
            counts = actual_counts(after.json())
            assert counts, f"the consistency answer has no actual counts: {after.text[:500]}"
        else:
            counts = per_service_counts(pack.pack_id)
            assert counts is not None, (
                f"consistency of a deleted pack answered {after.status_code}; "
                "set SERVICE_URLS to read the test data hooks of each service")
        left = {k: v for k, v in counts.items() if v}
        assert not left, f"records remain after teardown: {left}"

        # The customer is gone in identity (and the CRM contact with it).
        assert_problem(gateway.sign_in(customer.email, customer.password), 401, "INVALID_CREDENTIALS")
        # The car is gone in vehicle-service. The old token can still be valid until exp.
        status = api.get(f"/v1/vehicles/{vin}/status")
        assert status.status_code in (401, 404), status.status_code
        # The agent cannot find the customer.
        hits = search_hits(care.search(customer.email))
        assert not [h for h in hits if h.get("userId") == customer.user_id], hits
        assert care.customer(customer.user_id).status_code == 404
    finally:
        if not deleted:
            tdm.delete(pack.pack_id)
