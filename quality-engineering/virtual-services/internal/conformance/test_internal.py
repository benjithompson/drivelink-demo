"""Consumer contract of the internal APIs and of the Care API.

The checks are what care-bff, vehicle-service and the Care Console need from these APIs. The same
suite runs against the real services and against the internal virtual services. Each API is skipped
when its base URL is not set:

  IDENTITY_URL, VEHICLE_URL, CHARGING_URL, AFTERSALES_URL, NOTIFICATION_URL   internal APIs
  CARE_API_URL                                                                the base of /care/api (a gateway, or drivelink-care-api)

  EXPECT_SCENARIOS=1   also check the X-Scenario <api>-unavailable answers (virtual services only)
  ALLOW_WRITES=1       also send the writes that change data (bookings, cases, charge settings).
                       Do not set it against a shared environment: the writes go to the baseline pack.

The data is the baseline pack (ARCHITECTURE.md section 6): usr-1001 Alex Rivera, DLEV26AURA0000101 (EV),
DLGS25SLACE000202 (ICE), agent@drivelink.test / care-demo.
Standard library only (pytest runs it).
"""
import base64
import json
import os
import time
import urllib.error
import urllib.request
from http.cookiejar import CookieJar

import pytest

EV, ICE, USER = "DLEV26AURA0000101", "DLGS25SLACE000202", "usr-1001"
AGENT_EMAIL, AGENT_PASSWORD = "agent@drivelink.test", "care-demo"
SCENARIOS = os.environ.get("EXPECT_SCENARIOS") == "1"
WRITES = os.environ.get("ALLOW_WRITES") == "1"


def base(name):
    url = os.environ.get(f"{name}_URL")
    if not url:
        pytest.skip(f"{name}_URL is not set")
    return url.rstrip("/")


def call(url, method="GET", body=None, headers=None, opener=None):
    h = {"accept": "application/json", "x-correlation-id": "conf-1", "x-caller": "care-bff", **(headers or {})}
    data = None
    if body is not None:
        h["content-type"] = "application/json"
        data = json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, method=method, headers=h)
    for attempt in range(2):
        try:
            with (opener or urllib.request.build_opener()).open(req, timeout=45) as r:
                status, text, hd = r.status, r.read().decode(), r.headers
            break
        except urllib.error.HTTPError as e:
            status, text, hd = e.code, e.read().decode(), e.headers
            break
        except (urllib.error.URLError, TimeoutError):
            if attempt:
                raise
    body = json.loads(text) if text and "json" in (hd.get("content-type") or "") else text
    return status, body, hd


def problem(status, body, code):
    assert isinstance(body, dict), body
    assert body["status"] == status and body["code"] == code
    assert body["correlationId"] == "conf-1"


# ------------------------------------------------------------------ identity

def test_identity_customer():
    b = base("IDENTITY")
    s, c, _ = call(f"{b}/internal/customers/{USER}")
    assert s == 200 and c["userId"] == USER and c["name"] == "Alex Rivera" and c["crmContactId"] == "C-usr-1001"
    assert "pin" not in c


def test_identity_pin_only_for_vehicle_service():
    s, c, _ = call(f"{base('IDENTITY')}/internal/customers/{USER}", headers={"x-caller": "vehicle-service"})
    assert s == 200 and c["pin"] == "1234"


def test_identity_unknown_customer():
    s, c, _ = call(f"{base('IDENTITY')}/internal/customers/usr-unknown-conf")
    assert s == 404
    problem(404, c, "NOT_FOUND")


@pytest.mark.parametrize("query,expect", [
    ("email=alex.rivera%40drivelink.test", [USER]),
    ("q=alex", [USER]),
    ("q=RIVERA", [USER]),
    ("q=nobody-zzz", []),
])
def test_identity_search(query, expect):
    s, found, _ = call(f"{base('IDENTITY')}/internal/customers?{query}")
    assert s == 200 and isinstance(found, list)
    ids = [f["userId"] for f in found]
    assert all(e in ids for e in expect) and (expect or not ids)


def agent_id():
    s, found, _ = call(f"{base('IDENTITY')}/internal/customers?email=agent%40drivelink.test")
    assert s == 200 and len(found) == 1 and found[0]["role"] == "AGENT"
    return found[0]["userId"]


def test_identity_agent_token():
    s, t, _ = call(f"{base('IDENTITY')}/v1/auth/token", "POST", {"email": AGENT_EMAIL, "password": AGENT_PASSWORD})
    assert s == 200
    claims = json.loads(base64.urlsafe_b64decode(t["accessToken"].split(".")[1] + "=="))
    assert claims["iss"] == "drivelink-identity" and claims["role"] == "AGENT" and claims["sub"] == agent_id()
    assert claims["exp"] > time.time()


def test_identity_wrong_password():
    s, c, _ = call(f"{base('IDENTITY')}/v1/auth/token", "POST", {"email": AGENT_EMAIL, "password": "wrong"})
    assert s == 401
    problem(401, c, "INVALID_CREDENTIALS")


# ------------------------------------------------------------------ vehicle

def test_vehicle_list():
    b = base("VEHICLE")
    s, vs, _ = call(f"{b}/internal/vehicles?ownerUserId={USER}")
    assert s == 200 and {v["vin"] for v in vs} >= {EV, ICE}
    s, vs, _ = call(f"{b}/internal/vehicles?ownerUserId=usr-unknown-conf")
    assert s == 200 and vs == []


@pytest.mark.parametrize("vin,powertrain", [(EV, "EV"), (ICE, "ICE")])
def test_vehicle_registry_and_status(vin, powertrain):
    b = base("VEHICLE")
    s, v, _ = call(f"{b}/internal/vehicles/{vin}")
    assert s == 200 and v["ownerUserId"] == USER and v["powertrain"] == powertrain
    s, st, _ = call(f"{b}/internal/vehicles/{vin}/status")
    assert s == 200 and st["vin"] == vin and isinstance(st["locked"], bool)
    assert isinstance(st["batteryPct" if powertrain == "EV" else "fuelPct"], (int, float))


def test_vehicle_unknown():
    b = base("VEHICLE")
    for path in ("/internal/vehicles/ZZZZZZZZZZZZZZZZZ", "/internal/vehicles/ZZZZZZZZZZZZZZZZZ/status", "/internal/commands/cmd-unknown-conf"):
        s, c, _ = call(b + path)
        assert s == 404, path
        problem(404, c, "NOT_FOUND")


def test_vehicle_command_and_poll():
    b = base("VEHICLE")
    s, cmd, _ = call(f"{b}/internal/vehicles/{EV}/commands", "POST", {"type": "LOCK"}, {"x-actor": "usr-conf"})
    assert s == 202 and cmd["type"] == "LOCK" and cmd["status"] in ("QUEUED", "PENDING")
    for _ in range(20):
        s, p, _ = call(f"{b}/internal/commands/{cmd['commandId']}")
        assert s == 200 and p["commandId"] == cmd["commandId"] and p["type"] == "LOCK"
        if p["status"] not in ("QUEUED", "PENDING"):
            break
        time.sleep(0.5)
    assert p["status"] == "SUCCEEDED"


def test_vehicle_bad_command_type():
    s, c, _ = call(f"{base('VEHICLE')}/internal/vehicles/{EV}/commands", "POST", {"type": "BOGUS"})
    assert s == 400
    problem(400, c, "INVALID_REQUEST")


# ------------------------------------------------------------------ charging

def test_charging_settings():
    b = base("CHARGING")
    s, cs, _ = call(f"{b}/internal/vehicles/{EV}/charge-settings")
    assert s == 200 and isinstance(cs["acTargetPct"], int) and isinstance(cs["dcTargetPct"], int)
    s, c, _ = call(f"{b}/internal/vehicles/{ICE}/charge-settings")
    assert s == 404
    problem(404, c, "NOT_FOUND")


def test_charging_update_same_values():
    """care-bff sends the full settings (current values merged with the change). The same values change nothing."""
    b = base("CHARGING")
    _, cs, _ = call(f"{b}/internal/vehicles/{EV}/charge-settings")
    s, out, _ = call(f"{b}/internal/vehicles/{EV}/charge-settings", "PUT", cs)
    assert s == 200 and out["acTargetPct"] == cs["acTargetPct"] and out["dcTargetPct"] == cs["dcTargetPct"]


# ------------------------------------------------------------------ aftersales

def test_aftersales_reads():
    b = base("AFTERSALES")
    s, centers, _ = call(f"{b}/internal/service-centers")
    assert s == 200 and {c["id"] for c in centers} == {"sc-204", "sc-311", "sc-415"}
    s, reqs, _ = call(f"{b}/internal/vehicles/{EV}/service-requests")
    assert s == 200 and isinstance(reqs, list)


@pytest.mark.skipif(not WRITES, reason="ALLOW_WRITES is not 1")
def test_aftersales_booking():
    s, r, _ = call(f"{base('AFTERSALES')}/internal/vehicles/{EV}/service-requests", "POST",
                   {"serviceCenterId": "sc-204", "preferredDate": "2026-12-03", "notes": "Conformance check"}, {"x-actor": "usr-conf"})
    assert s == 201 and r["requestId"].startswith("srq-") and r["status"] == "CONFIRMED"


# ------------------------------------------------------------------ notification

def test_notification_alerts():
    b = base("NOTIFICATION")
    s, alerts, _ = call(f"{b}/internal/alerts?userId={USER}")
    assert s == 200 and alerts and all({"id", "type", "title", "createdAt", "read"} <= set(a) for a in alerts)
    s, alerts, _ = call(f"{b}/internal/alerts?userId=usr-unknown-conf")
    assert s == 200 and alerts == []


# ------------------------------------------------------------------ scenarios (virtual services)

@pytest.mark.skipif(not SCENARIOS, reason="EXPECT_SCENARIOS is not 1")
@pytest.mark.parametrize("name,path", [
    ("IDENTITY", f"/internal/customers/{USER}"), ("VEHICLE", f"/internal/vehicles/{EV}/status"),
    ("CHARGING", f"/internal/vehicles/{EV}/charge-settings"), ("AFTERSALES", "/internal/service-centers"),
    ("NOTIFICATION", f"/internal/alerts?userId={USER}"), ("CARE_API", "/care/api/info"),
])
def test_unavailable_scenario(name, path):
    api = name.lower().replace("_", "-")
    s, c, _ = call(base(name) + path, headers={"x-scenario": f"{api}-unavailable"})
    assert s == 503
    problem(503, c, "UNAVAILABLE")


# ------------------------------------------------------------------ Care API (what the Care Console needs)

@pytest.fixture
def care():
    b = base("CARE_API")
    jar = CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    return b, opener


def test_care_session(care):
    b, op = care
    s, c, _ = call(f"{b}/care/api/session", opener=op)
    assert s == 401
    problem(401, c, "TOKEN_EXPIRED")
    s, c, _ = call(f"{b}/care/api/session", "POST", {"email": AGENT_EMAIL, "password": "wrong"}, opener=op)
    assert s == 401
    problem(401, c, "INVALID_CREDENTIALS")
    s, sess, _ = call(f"{b}/care/api/session", "POST", {"email": AGENT_EMAIL, "password": AGENT_PASSWORD}, opener=op)
    assert s == 200 and sess["agent"]["role"] == "AGENT" and sess["agent"]["email"] == AGENT_EMAIL
    s, again, _ = call(f"{b}/care/api/session", opener=op)
    assert s == 200 and again["agent"]["userId"] == sess["agent"]["userId"]
    s, _, _ = call(f"{b}/care/api/session", "DELETE", opener=op)
    assert s in (200, 204)
    s, _, _ = call(f"{b}/care/api/session", opener=op)
    assert s == 401


def signed_in(care):
    b, op = care
    s, _, _ = call(f"{b}/care/api/session", "POST", {"email": AGENT_EMAIL, "password": AGENT_PASSWORD}, opener=op)
    assert s == 200
    return b, op


def test_care_needs_session(care):
    b, op = care
    s, c, _ = call(f"{b}/care/api/customers/{USER}", opener=op)
    assert s == 401


@pytest.mark.parametrize("q,match", [("alex", "TEXT"), ("alex.rivera@drivelink.test", "EMAIL"), (EV, "VIN")])
def test_care_search(care, q, match):
    b, op = signed_in(care)
    s, r, _ = call(f"{b}/care/api/customers?q={urllib.request.quote(q)}", opener=op)
    assert s == 200 and r["matchType"] == match and USER in [c["userId"] for c in r["customers"]]


def test_care_search_no_match(care):
    b, op = signed_in(care)
    s, r, _ = call(f"{b}/care/api/customers?q=nobody-zzz", opener=op)
    assert s == 200 and r["customers"] == [] and r["query"] == "nobody-zzz"


def test_care_customer_360(care):
    b, op = signed_in(care)
    s, c, _ = call(f"{b}/care/api/customers/{USER}", opener=op)
    assert s == 200 and c["customer"]["name"] == "Alex Rivera"
    assert {v["vin"] for v in c["vehicles"]} >= {EV, ICE}
    assert isinstance(c["alerts"], list) and isinstance(c["crmCases"], list) and isinstance(c["serviceCenters"], list)
    s, c, _ = call(f"{b}/care/api/customers/usr-unknown-conf", opener=op)
    assert s == 404


@pytest.mark.skipif(not WRITES, reason="ALLOW_WRITES is not 1")
def test_care_command(care):
    b, op = signed_in(care)
    s, r, _ = call(f"{b}/care/api/vehicles/{EV}/commands", "POST", {"type": "LOCK"}, opener=op)
    assert s == 202 and r["command"]["type"] == "LOCK" and r["caseNote"]["vin"] == EV
    cid = r["command"]["commandId"]
    for _ in range(20):
        s, p, _ = call(f"{b}/care/api/vehicles/{EV}/commands/{cid}", opener=op)
        assert s == 200 and p["commandId"] == cid
        if p["status"] not in ("QUEUED", "PENDING"):
            break
        time.sleep(0.5)
    assert p["status"] == "SUCCEEDED"


@pytest.mark.skipif(not WRITES, reason="ALLOW_WRITES is not 1")
def test_care_writes(care):
    b, op = signed_in(care)
    s, r, _ = call(f"{b}/care/api/vehicles/{EV}/charge-settings", "PUT", {"acTargetPct": 80, "dcTargetPct": 90}, opener=op)
    assert s == 200 and r["chargeSettings"]["acTargetPct"] == 80 and r["chargeSettings"]["dcTargetPct"] == 90
    assert r["caseNote"]["subject"] == "Charge limits changed"
    s, r, _ = call(f"{b}/care/api/vehicles/{EV}/service-requests", "POST",
                   {"serviceCenterId": "sc-204", "preferredDate": "2026-12-03", "notes": "Conformance check"}, opener=op)
    assert s == 201 and r["status"] == "CONFIRMED"
    s, r, _ = call(f"{b}/care/api/customers/{USER}/cases", "POST", {"subject": 'Says "hello"', "description": "Line 1\nLine 2", "vin": EV}, opener=op)
    assert s == 201 and r["subject"] == 'Says "hello"' and r["description"] == "Line 1\nLine 2" and r["vin"] == EV


# ------------------------------------------------------------------ Care API with no gateway (virtual service only)
# Care Console 2.0 can call drivelink-care-api directly from another origin. The browser then sends a CORS
# preflight and no cookie, so the console signs in for a token and sends "Authorization: Bearer <token>".

ORIGIN = {"origin": "http://localhost:18093"}


@pytest.mark.skipif(not SCENARIOS, reason="EXPECT_SCENARIOS is not 1 (the real care-bff has no token mode)")
def test_care_direct_preflight():
    b = base("CARE_API")
    s, _, hd = call(f"{b}/care/api/customers/{USER}", "OPTIONS", headers=ORIGIN | {
        "access-control-request-method": "GET", "access-control-request-headers": "authorization,x-correlation-id,x-scenario"})
    assert s in (200, 204)
    assert hd.get("access-control-allow-origin") == "*"
    allowed = (hd.get("access-control-allow-headers") or "").lower()
    assert all(h in allowed for h in ("authorization", "content-type", "x-correlation-id", "x-scenario"))
    assert "PUT" in (hd.get("access-control-allow-methods") or "")


@pytest.mark.skipif(not SCENARIOS, reason="EXPECT_SCENARIOS is not 1 (the real care-bff has no token mode)")
def test_care_direct_token():
    b = base("CARE_API")
    s, c, hd = call(f"{b}/care/api/customers/{USER}", headers=ORIGIN)
    assert s == 401 and hd.get("access-control-allow-origin") == "*"
    s, sess, hd = call(f"{b}/care/api/session", "POST", {"email": AGENT_EMAIL, "password": AGENT_PASSWORD}, headers=ORIGIN)
    assert s == 200 and sess["token"] and hd.get("access-control-allow-origin") == "*"
    assert "x-correlation-id" in (hd.get("access-control-expose-headers") or "").lower()
    auth = ORIGIN | {"authorization": f"Bearer {sess['token']}"}
    s, again, _ = call(f"{b}/care/api/session", headers=auth)
    assert s == 200 and again["agent"]["email"] == AGENT_EMAIL
    s, c, hd = call(f"{b}/care/api/customers/{USER}", headers=auth)
    assert s == 200 and c["customer"]["name"] == "Alex Rivera" and hd.get("access-control-allow-origin") == "*"
    s, r, _ = call(f"{b}/care/api/vehicles/{EV}/commands", "POST", {"type": "UNLOCK"}, headers=auth)
    assert s == 202 and r["command"]["type"] == "UNLOCK"
    s, c, _ = call(f"{b}/care/api/customers/{USER}", headers=ORIGIN | {"authorization": "Bearer wrong"})
    assert s == 401
