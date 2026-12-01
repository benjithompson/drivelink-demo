"""Flow (d): two data packs that exist at the same time never see each other's data.

The test makes two ev-owner packs in parallel, runs the same customer journey in both at the
same time, and checks every read against the own manifest only.
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack

import pytest

from care import EVENT_TIMEOUT_S, alerts, search_hits
from testkit import assert_problem, assert_status, poll_command, settings, wait_for

pytestmark = pytest.mark.slow


@pytest.fixture
def two_packs(tdm):
    """Make two packs at the same time. Delete both at the end, also when one creation fails."""
    def create(n: str):
        return tdm.create("ev-owner", label=f"qe-e2e {settings.run_label} isolation-{n}",
                          ttlMinutes=settings.pack_ttl_minutes, wait_timeout_s=settings.pack_timeout_s)

    with ExitStack() as stack:
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(create, n) for n in "ab"]
        errors = [f.exception() for f in futures if f.exception()]
        packs = [f.result() for f in futures if not f.exception()]
        for pack in packs:
            if not settings.keep_packs:
                stack.callback(tdm.delete, pack.pack_id)
        if errors:
            raise errors[0]
        yield packs


def _journey(gateway, pack) -> dict:
    customer = pack.customers[0]
    vin = customer.vehicles[0].vin
    api = gateway.signed_in(customer.email, customer.password)
    resp = api.send_command(vin, "UNLOCK", customer.pin)
    assert_status(resp, 202)
    assert poll_command(api, resp.json()["commandId"])[0]["status"] == "SUCCEEDED"

    def door_alert():
        r = api.get("/v1/alerts")
        assert_status(r, 200)
        return r.json() if any(a["type"] == "DOOR_UNLOCKED" for a in r.json()) else None

    return {"api": api, "customer": customer, "vin": vin,
            "vehicles": api.get("/v1/vehicles").json(),
            "alerts": wait_for(door_alert, timeout_s=EVENT_TIMEOUT_S, what="DOOR_UNLOCKED alert")}


def test_two_packs_never_see_each_other(gateway, care, two_packs):
    a, b = two_packs
    assert a.pack_id != b.pack_id
    assert not set(a.vins) & set(b.vins)
    assert {c.email for c in a.people}.isdisjoint(c.email for c in b.people)

    with ThreadPoolExecutor(max_workers=2) as pool:
        ra, rb = pool.map(lambda p: _journey(gateway, p), two_packs)

    for mine, theirs, pack in ((ra, rb, a), (rb, ra, b)):
        assert {v["vin"] for v in mine["vehicles"]} == set(pack.vins)
        assert {al.get("vin") for al in mine["alerts"]} <= set(pack.vins), mine["alerts"]
        api = mine["api"]
        assert_problem(api.get(f"/v1/vehicles/{theirs['vin']}/status"), 404, "NOT_FOUND")
        assert_problem(api.send_command(theirs["vin"], "LOCK", mine["customer"].pin), 404, "NOT_FOUND")
        other_alert_ids = {al["id"] for al in theirs["alerts"]}
        assert not other_alert_ids & {al["id"] for al in mine["alerts"]}

        # The agent view of one customer holds only that customer's data.
        c360 = care.customer_360(mine["customer"].user_id)
        assert {al.get("vin") for al in alerts(c360)} <= set(pack.vins)
        hits = search_hits(care.search(mine["customer"].email))
        assert [h.get("userId") for h in hits] == [mine["customer"].user_id], hits
