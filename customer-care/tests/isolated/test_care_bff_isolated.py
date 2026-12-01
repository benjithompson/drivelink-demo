"""Component tests of care-bff alone. Owner: Customer Care.

care-bff runs as the only container. Each HTTP API that it calls is a BlazeMeter virtual service:
drivelink-identity, -vehicle, -charging, -aftersales, -notification and -crm.

  platform/bin/env isolate care-bff                 # care-bff on http://localhost:18090
  ISOLATED_URL=http://localhost:18090 uv run --with pytest pytest customer-care/tests/isolated -q
  platform/bin/env down --name iso-care-bff

The tests check the logic of care-bff, not the neighbors: the sign-in rules, the search types, the
Customer 360 assembly, the partial failure of each neighbor (X-Scenario <api>-unavailable), the merge of
the charge settings, and the case notes. The data is the baseline records of the virtual services.
Standard library only (pytest runs it).
"""
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from http.cookiejar import CookieJar

import pytest

URL = os.environ.get("ISOLATED_URL", "").rstrip("/")
pytestmark = pytest.mark.skipif(not URL, reason="ISOLATED_URL is not set (platform/bin/env isolate care-bff)")
EV, ICE, USER = "DLEV26AURA0000101", "DLGS25SLACE000202", "usr-1001"


class Client:
    def __init__(self):
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))

    def call(self, method, path, body=None, scenario=None):
        h = {"accept": "application/json"}
        if scenario:
            h["x-scenario"] = scenario
        data = None
        if body is not None:
            h["content-type"] = "application/json"
            data = json.dumps(body).encode()
        req = urllib.request.Request(URL + path, data=data, method=method, headers=h)
        try:
            with self.opener.open(req, timeout=60) as r:
                status, text = r.status, r.read().decode()
        except urllib.error.HTTPError as e:
            status, text = e.code, e.read().decode()
        return status, (json.loads(text) if text else None)


@pytest.fixture
def agent():
    c = Client()
    s, body = c.call("POST", "/care/api/session", {"email": "agent@drivelink.test", "password": "care-demo"})
    assert s == 200 and body["agent"]["role"] == "AGENT"
    return c


def test_sign_in_wrong_password_is_401():
    s, body = Client().call("POST", "/care/api/session", {"email": "agent@drivelink.test", "password": "wrong"})
    assert s == 401 and body["code"] == "INVALID_CREDENTIALS"


def test_sign_in_identity_down_is_502():
    s, body = Client().call("POST", "/care/api/session", {"email": "agent@drivelink.test", "password": "care-demo"},
                            scenario="identity-unavailable")
    assert s == 502 and "identity-service" in body["detail"]


def test_api_needs_a_session():
    s, body = Client().call("GET", f"/care/api/customers/{USER}")
    assert s == 401 and body["code"] == "TOKEN_EXPIRED"


@pytest.mark.parametrize("q,match", [("alex", "TEXT"), ("alex.rivera@drivelink.test", "EMAIL"), (EV, "VIN"), (EV.lower(), "VIN")])
def test_search_type(agent, q, match):
    s, body = agent.call("GET", "/care/api/customers?q=" + urllib.parse.quote(q))
    assert s == 200 and body["matchType"] == match
    assert [c["userId"] for c in body["customers"]] == [USER]


def test_customer_360_complete(agent):
    s, c = agent.call("GET", f"/care/api/customers/{USER}")
    assert s == 200 and c["partial"] is False
    assert c["customer"]["name"] == "Alex Rivera" and c["crmContact"]["id"] == "C-usr-1001"
    vehicles = {v["vin"]: v for v in c["vehicles"]}
    assert set(vehicles) == {EV, ICE}
    assert "error" not in vehicles[EV]["chargeSettings"]
    assert {s["id"] for s in c["serviceCenters"]} == {"sc-204", "sc-311", "sc-415"}


# One neighbor fails, the page still loads. Each case names the part that shows the error slot.
@pytest.mark.parametrize("scenario,slots", [
    ("identity-unavailable", ["customer"]),
    ("vehicle-unavailable", ["vehicles"]),
    ("notification-unavailable", ["alerts"]),
    ("aftersales-unavailable", ["serviceCenters"]),
    ("crm-unavailable", ["crmContact", "crmCases"]),
])
def test_customer_360_partial_failure(agent, scenario, slots):
    s, c = agent.call("GET", f"/care/api/customers/{USER}", scenario=scenario)
    assert s == 200 and c["partial"] is True
    for slot in slots:
        assert c[slot]["status"] == 503 and "unavailable" in c[slot]["error"]
    others = [k for k in ("customer", "vehicles", "alerts", "serviceCenters", "crmContact", "crmCases") if k not in slots]
    for k in others:
        assert not (isinstance(c[k], dict) and "error" in c[k]), k


def test_customer_360_charging_down_only_hides_charge_settings(agent):
    s, c = agent.call("GET", f"/care/api/customers/{USER}", scenario="charging-unavailable")
    assert s == 200 and c["partial"] is True
    ev = next(v for v in c["vehicles"] if v["vin"] == EV)
    assert ev["chargeSettings"]["status"] == 503
    assert isinstance(ev["status"], dict) and "error" not in ev["status"]


# battery-insights-service is in development: its virtual service is the only implementation.
# care-bff must handle each case of its contract, and never pass on a value that is not possible.
@pytest.mark.parametrize("scenario,expect", [
    (None, "READY"),
    ("insights-unavailable", "Battery insights unavailable (HTTP 503)"),
    ("insights-not-ready", "COMPUTING"),
    ("insights-bad-data", "Battery insights rejected (invalid data: stateOfHealthPct=112"),
    ("insights-v2-preview", "Battery insights rejected (invalid data: stateOfHealthPct missing"),
])
def test_customer_360_battery_insights(agent, scenario, expect):
    s, c = agent.call("GET", f"/care/api/customers/{USER}", scenario=scenario)
    assert s == 200
    vehicles = {v["vin"]: v for v in c["vehicles"]}
    b = vehicles[EV]["batteryInsights"]
    assert vehicles[ICE]["batteryInsights"] is None
    if "error" in b:
        assert b["error"].startswith(expect) and "fullChargeRangeMi" not in b
    else:
        assert b["status"] == expect
        if expect == "READY":
            assert 0 <= b["stateOfHealthPct"] <= 100 and b["fullChargeRangeMi"] >= 0


def test_command_and_poll(agent):
    s, r = agent.call("POST", f"/care/api/vehicles/{EV}/commands", {"type": "UNLOCK"})
    assert s == 202 and r["command"]["type"] == "UNLOCK"
    assert r["caseNote"]["subject"] == "Agent command UNLOCK" and r["caseNote"]["vin"] == EV
    cid = r["command"]["commandId"]
    for _ in range(10):
        s, p = agent.call("GET", f"/care/api/vehicles/{EV}/commands/{cid}")
        assert s == 200
        if p["status"] == "SUCCEEDED":
            break
        time.sleep(0.5)
    assert p["status"] == "SUCCEEDED"


def test_charge_settings_merge(agent):
    """care-bff reads the settings, merges the change, and writes the whole object."""
    s, r = agent.call("PUT", f"/care/api/vehicles/{EV}/charge-settings", {"acTargetPct": 70})
    assert s == 200
    assert r["chargeSettings"]["acTargetPct"] == 70 and r["chargeSettings"]["dcTargetPct"] == 90
    assert r["chargeSettings"]["schedules"], "the merge must keep the other fields"
    assert r["caseNote"]["subject"] == "Charge limits changed"


def test_charge_settings_charging_down_is_502(agent):
    s, body = agent.call("PUT", f"/care/api/vehicles/{EV}/charge-settings", {"acTargetPct": 70}, scenario="charging-unavailable")
    assert s == 502 and "charging-service" in body["detail"]


def test_book_service(agent):
    s, r = agent.call("POST", f"/care/api/vehicles/{EV}/service-requests", {"serviceCenterId": "sc-204", "preferredDate": "2026-12-03"})
    assert s == 201 and r["status"] == "CONFIRMED"


def test_log_case(agent):
    s, r = agent.call("POST", f"/care/api/customers/{USER}/cases", {"subject": "Isolated test", "description": "care-bff alone", "vin": EV})
    assert s == 201 and r["subject"] == "Isolated test" and r["contactId"] == "C-usr-1001"
