#!/usr/bin/env python3
"""Build and operate the internal virtual services: one BlazeMeter virtual service for each internal API.

Targets (--only, default all):
  identity      drivelink-identity       IDENTITY_VS_URL      identity-service /internal/customers, /v1/auth/token
  vehicle       drivelink-vehicle        VEHICLE_VS_URL       vehicle-service /internal/vehicles, /internal/commands
  charging      drivelink-charging       CHARGING_VS_URL      charging-service /internal/.../charge-settings
  aftersales    drivelink-aftersales     AFTERSALES_VS_URL    aftersales-service /internal/service-centers, .../service-requests
  notification  drivelink-notification   NOTIFICATION_VS_URL  notification-service /internal/alerts
  care-api      drivelink-care-api       CARE_API_VS_URL      care-bff /care/api (for the Care Console)
  battery-insights drivelink-battery-insights BATTERY_INSIGHTS_VS_URL  battery-insights-service (in development:
                the answers come from the contract examples in vehicle-data/contracts/battery-insights/)

Commands:
  plan      write transactions.json (the planned transactions of all targets); no BlazeMeter call
  apply     plan, then for each target: find or make the service, sync the transactions by name, find or
            make the virtual service, assign the transactions, deploy (or configure), wait for RUNNING,
            and write the URL into secrets.properties (repository root). The URLs are not printed.
  status    service id, virtual service id, status, transactions
  stop      stop the virtual services
  test      run the conformance suite (conformance/) against the URLs in secrets.properties,
            with EXPECT_SCENARIOS=1 and ALLOW_WRITES=1 (extra arguments go to pytest)

The answers come from recorded/<target>/*.json (made by record.py from a real environment). The target
battery-insights has no real service to record: its answers are the example files of its contract.
The identity token is an HS256 JWT signed with the dev secret "dev-only-change-me". It is valid only
in an environment with that JWT_SECRET (platform/bin/env up --dev-secrets, or the isolate command).

Credentials: env BLAZEMETER_API_KEY = path to a JSON file with "id" and "secret" (Basic auth).
The default is api-key.json in the repository root. Standard library only.
"""
import argparse
import base64
import hashlib
import hmac
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from http import HTTPStatus
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = next(d for d in [HERE, *HERE.parents] if (d / ".git").exists())
SECRETS = ROOT / "secrets.properties"
RECORDED = HERE / "recorded"
INSIGHTS_EXAMPLES = ROOT / "vehicle-data" / "contracts" / "battery-insights" / "examples"
API = "https://mock.blazemeter.com/api/v1"
WORKSPACE = 2194183  # account "BlazeMeter SE Demo" (291446), workspace "Ben T"
PREFIX = "drivelink "
VS_SETTINGS = {  # BlazeMeter cloud, US East, HTTPS endpoint, no match -> 404 (as the other DriveLink virtual services)
    "harborId": "5c544422c7dc9735767b23ce",
    "shipId": "5d3ccab3526ad28f53205574",
    "endpointPreference": "HTTPS",
    "noMatchingRequestPreference": "return404",
    "httpRunnerEnabled": True,
}
TARGETS = {
    "identity": ("drivelink-identity", "IDENTITY_VS_URL"),
    "vehicle": ("drivelink-vehicle", "VEHICLE_VS_URL"),
    "charging": ("drivelink-charging", "CHARGING_VS_URL"),
    "aftersales": ("drivelink-aftersales", "AFTERSALES_VS_URL"),
    "notification": ("drivelink-notification", "NOTIFICATION_VS_URL"),
    "care-api": ("drivelink-care-api", "CARE_API_VS_URL"),
    "battery-insights": ("drivelink-battery-insights", "BATTERY_INSIGHTS_VS_URL"),
}

EV, ICE = "DLEV26AURA0000101", "DLGS25SLACE000202"
AGENT = {"userId": "usr-9001", "email": "agent@drivelink.test", "password": "care-demo", "name": "Casey Morgan"}
COMMAND_TYPES = ["LOCK", "UNLOCK", "START", "STOP", "HORN_LIGHTS", "LIGHTS", "CHARGE_START", "CHARGE_STOP"]
DEV_JWT_SECRET = "dev-only-change-me"
TOKEN_EXP = 1893456000  # 2030-01-01T00:00:00Z
SESSION = "vs-agent-session"

CID = "${#if request.headers.X-Correlation-Id}${request.headers.X-Correlation-Id}${/if}"
RAND8 = "${randomValue length=8 type='ALPHANUMERIC' lowercase=true}"
RAND12 = "${randomValue length=12 type='ALPHANUMERIC' lowercase=true}"


class ApiError(Exception):
    pass


# ---------------------------------------------------------------- plan helpers

def rx(path):
    """Regex for one exact path, with an optional query string."""
    return "^" + re.escape(path) + r"(\?.*)?$"


def rec(target, name):
    return json.loads((RECORDED / target / f"{name}.json").read_text())


def dumps(body):
    return json.dumps(body, ensure_ascii=False, separators=(",", ":"))


def T(name, method, url, *, rec_=None, body=None, status=None, ctype=None, prio=5, headers=(), query=(), body_json=(), resp_headers=None, repl=(),
      delay=(0, 0)):
    """One planned transaction. body is a string (a template) or a JSON value. delay = (lower, upper) ms, uniform."""
    if rec_ is not None:
        status = status or rec_["status"]
        ctype = ctype or rec_["contentType"]
        if body is None:
            body = rec_["body"]
    text = "" if body is None else (body if isinstance(body, str) else dumps(body))
    text = text.replace('"correlationId":"rec-1"', f'"correlationId":"{CID}"')
    for old, new in repl:
        text = text.replace(old, new)
    if "}}}" in text:  # SV breaks such a template without an error (upstreams/README.md, Findings about SV)
        text = text.replace("}}}", "}} }")
    rh = {"Content-Type": ctype} if ctype and text else {}
    rh["X-Correlation-Id"] = CID
    rh.update(resp_headers or {})
    return {"name": PREFIX + name, "priority": prio,
            "request": {"method": method, "urlRegex": url,
                        "headers": [{"key": k, "matcher": m, "value": v} for k, m, v in headers],
                        "query": [{"key": k, "matcher": m, "value": v} for k, m, v in query],
                        "bodyJson": list(body_json)},
            "response": {"status": status or 200, "headers": rh, "body": text, "delayMs": list(delay)}}


def problem(status, code, title, detail):
    return {"type": f"https://drivelink.test/problems/{code.lower().replace('_', '-')}", "title": title,
            "status": status, "code": code, "detail": detail, "correlationId": "rec-1"}


def unavailable(api, label, resp_headers=None):
    """X-Scenario: <api>-unavailable -> 503 on every path (except /healthz), for 4 methods."""
    body = problem(503, "UNAVAILABLE", "Service unavailable", f"Scenario {api}-unavailable: {label} is not available.")
    return [T(f"{api}-unavailable {m}", m, r"^/(?!healthz).*$", body=body, status=503, ctype="application/problem+json",
              prio=1, headers=[("X-Scenario", "equals", f"{api}-unavailable")], resp_headers=resp_headers) for m in ("GET", "POST", "PUT", "DELETE")]


def jwt_dev():
    """An agent access token signed with the dev secret (build time; never stored in the repository)."""
    enc = lambda o: base64.urlsafe_b64encode(json.dumps(o, separators=(",", ":")).encode()).rstrip(b"=").decode()
    claims = {"iss": "drivelink-identity", "aud": "drivelink", "sub": AGENT["userId"], "email": AGENT["email"],
              "name": AGENT["name"], "role": "AGENT", "iat": 1795219200, "exp": TOKEN_EXP, "jti": "vs-agent-token"}
    head = f"{enc({'alg': 'HS256', 'typ': 'JWT'})}.{enc(claims)}"
    sig = base64.urlsafe_b64encode(hmac.new(DEV_JWT_SECRET.encode(), head.encode(), hashlib.sha256).digest()).rstrip(b"=").decode()
    return f"{head}.{sig}"


# ---------------------------------------------------------------- plans

def plan_identity():
    r = lambda n: rec("identity", n)
    return [
        T("healthz", "GET", rx("/healthz"), rec_=r("healthz")),
        T("customer usr-1001 with pin", "GET", rx("/internal/customers/usr-1001"), rec_=r("customer-pin"), prio=4,
          headers=[("X-Caller", "equals", "vehicle-service")]),
        T("customer usr-1001", "GET", rx("/internal/customers/usr-1001"), rec_=r("customer")),
        T("customer usr-9001", "GET", rx("/internal/customers/usr-9001"), rec_=r("customer-agent")),
        T("customer unknown", "GET", r"^/internal/customers/[^/?]+(\?.*)?$", rec_=r("customer-404"), prio=9,
          repl=[("usr-unknown", "${request.path.[2]}")]),
        T("search email alex", "GET", rx("/internal/customers"), rec_=r("search-email"), query=[("email", "equals", "alex.rivera@drivelink.test")]),
        T("search email agent", "GET", rx("/internal/customers"), rec_=r("search-email-agent"), query=[("email", "equals", AGENT["email"])]),
        T("search text alex", "GET", rx("/internal/customers"), rec_=r("search-text"), prio=6, query=[("q", "matches", "(?i).*(alex|rivera).*")]),
        T("search no match", "GET", rx("/internal/customers"), rec_=r("search-empty"), prio=9),
        T("token agent", "POST", rx("/v1/auth/token"), status=200, ctype="application/json",
          body={"accessToken": jwt_dev(), "expiresIn": 3600, "refreshToken": "rt-vs-agent"},
          body_json=[f"[[$.email, equalTo({AGENT['email']})]]", f"[[$.password, equalTo({AGENT['password']})]]"]),
        T("token refused", "POST", rx("/v1/auth/token"), rec_=r("token-401"), prio=9),
    ] + unavailable("identity", "identity-service")


def command_body(t):
    return {"commandId": f"cmd-{t.lower().replace('_', '-')}-{RAND8}", "type": t, "status": "QUEUED", "createdAt": "${now}", "updatedAt": "${now}"}


def plan_vehicle():
    r = lambda n: rec("vehicle", n)
    known = f"({EV}|{ICE})"
    out = [
        T("healthz", "GET", rx("/healthz"), rec_=r("healthz")),
        T("list usr-1001", "GET", rx("/internal/vehicles"), rec_=r("list"), query=[("ownerUserId", "equals", "usr-1001")]),
        T("list other", "GET", rx("/internal/vehicles"), rec_=r("list-empty"), prio=9),
        T("vehicle EV", "GET", rx(f"/internal/vehicles/{EV}"), rec_=r("vehicle-ev")),
        T("vehicle ICE", "GET", rx(f"/internal/vehicles/{ICE}"), rec_=r("vehicle-ice")),
        T("vehicle unknown", "GET", r"^/internal/vehicles/[^/?]+(\?.*)?$", rec_=r("vehicle-404"), prio=9),
        T("status EV", "GET", rx(f"/internal/vehicles/{EV}/status"), rec_=r("status-ev")),
        T("status ICE", "GET", rx(f"/internal/vehicles/{ICE}/status"), rec_=r("status-ice")),
        T("status unknown", "GET", r"^/internal/vehicles/[^/?]+/status(\?.*)?$", rec_=r("vehicle-404"), prio=9),
        T("command bad type", "POST", rf"^/internal/vehicles/{known}/commands(\?.*)?$", rec_=r("command-400"), prio=8),
        T("command unknown vehicle", "POST", r"^/internal/vehicles/[^/?]+/commands(\?.*)?$", rec_=r("vehicle-404"), prio=9),
        T("poll unknown", "GET", r"^/internal/commands/[^/?]+(\?.*)?$", rec_=r("poll-404"), prio=9),
    ]
    for t in COMMAND_TYPES:
        slug = t.lower().replace("_", "-")
        out.append(T(f"command {t}", "POST", rf"^/internal/vehicles/{known}/commands(\?.*)?$", status=202,
                     ctype="application/json", body=command_body(t), body_json=[f"[[$.type, equalTo({t})]]"]))
        out.append(T(f"poll {t}", "GET", rf"^/internal/commands/cmd\-{re.escape(slug)}\-[^/?]+(\?.*)?$", ctype="application/json",
                     body={"commandId": "${request.path.[2]}", "type": t, "status": "SUCCEEDED", "createdAt": "${now}", "updatedAt": "${now}"}))
    return out + unavailable("vehicle", "vehicle-service")


def plan_charging():
    r = lambda n: rec("charging", n)
    nf = problem(404, "NOT_FOUND", "Not found", "No vehicle with this VIN.")
    return [
        T("healthz", "GET", rx("/healthz"), rec_=r("healthz")),
        T("settings EV", "GET", rx(f"/internal/vehicles/{EV}/charge-settings"), rec_=r("settings-ev")),
        T("settings ICE", "GET", rx(f"/internal/vehicles/{ICE}/charge-settings"), rec_=r("settings-ice-404")),
        T("settings unknown", "GET", r"^/internal/vehicles/[^/?]+/charge-settings(\?.*)?$", body=nf, status=404,
          ctype="application/problem+json", prio=9),
        # The real service stores and returns the settings. The virtual service returns the request body.
        T("update EV", "PUT", rx(f"/internal/vehicles/{EV}/charge-settings"), body="${request.body}", ctype="application/json"),
        T("update ICE", "PUT", rx(f"/internal/vehicles/{ICE}/charge-settings"), rec_=r("settings-ice-404")),
        T("update unknown", "PUT", r"^/internal/vehicles/[^/?]+/charge-settings(\?.*)?$", body=nf, status=404,
          ctype="application/problem+json", prio=9),
    ] + unavailable("charging", "charging-service")


def plan_aftersales():
    r = lambda n: rec("aftersales", n)
    return [
        T("healthz", "GET", rx("/healthz"), rec_=r("healthz")),
        T("service centers", "GET", rx("/internal/service-centers"), rec_=r("centers")),
        T("requests EV", "GET", rx(f"/internal/vehicles/{EV}/service-requests"), rec_=r("requests-ev")),
        T("requests ICE", "GET", rx(f"/internal/vehicles/{ICE}/service-requests"), rec_=r("requests-ice")),
        T("requests other", "GET", r"^/internal/vehicles/[^/?]+/service-requests(\?.*)?$", body=[], ctype="application/json", prio=9),
        T("create", "POST", r"^/internal/vehicles/[^/?]+/service-requests(\?.*)?$", status=201, ctype="application/json",
          body={"requestId": f"srq-{RAND12}", "status": "CONFIRMED"}),
    ] + unavailable("aftersales", "aftersales-service")


def plan_notification():
    r = lambda n: rec("notification", n)
    return [
        T("healthz", "GET", rx("/healthz"), rec_=r("healthz")),
        T("alerts usr-1001", "GET", rx("/internal/alerts"), rec_=r("alerts"), query=[("userId", "equals", "usr-1001")]),
        T("alerts other", "GET", r"^/internal/alerts(\?.*)?$", rec_=r("alerts-empty"), prio=9),
    ] + unavailable("notification", "notification-service")


def plan_care_api():
    r = lambda n: rec("care-api", n)
    ck = [("Cookie", "matches", rf".*care_session={SESSION}.*")]
    env_note = "virtual (drivelink-care-api)"
    info = r("info")["body"] | {"environment": env_note}
    # "token": for a console that calls this virtual service directly from another origin (no gateway). The browser
    # does not send the SameSite=Lax cookie on such a call, so that console sends "Authorization: Bearer <token>".
    signed = r("signin-200")["body"] | {"expiresAt": "2030-01-01T00:00:00.000Z", "environment": env_note, "token": SESSION}
    session = r("signin-200")["body"] | {"expiresAt": "2030-01-01T00:00:00.000Z", "environment": env_note}
    set_ck = {"Set-Cookie": f"care_session={SESSION}; Path=/care; HttpOnly; SameSite=Lax"}
    clear_ck = {"Set-Cookie": "care_session=; Path=/care; Max-Age=0; HttpOnly; SameSite=Lax"}
    login = [f"[[$.email, equalTo({AGENT['email']})]]", f"[[$.password, equalTo({AGENT['password']})]]"]
    vin_p = r"[A-HJ-NPR-Za-hj-npr-z0-9]{17}"
    jp = lambda f: f"(jsonPath request.body '$.{f}')"
    case = ('{"caseNumber":"CS-${randomValue length=6 type=\'NUMERIC\'}","contactId":"C-usr-1001","subject":${toJson ' + jp("subject") + '},'
            '"status":"NEW","createdAt":"${now}","description":${#if ' + jp("description") + '}${toJson ' + jp("description") + '}${else}""${/if},'
            '"channel":"CARE","vin":${#if ' + jp("vin") + '}${toJson ' + jp("vin") + '}${else}null${/if} }')
    ac = "${#if " + jp("acTargetPct") + "}${jsonPath request.body '$.acTargetPct'}${else}80${/if}"
    dc = "${#if " + jp("dcTargetPct") + "}${jsonPath request.body '$.dcTargetPct'}${else}90${/if}"
    charge = r("charge-200")["body"]
    charge["chargeSettings"] |= {"acTargetPct": "@AC@", "dcTargetPct": "@DC@"}
    charge["caseNote"] |= {"caseNumber": "CS-${randomValue length=6 type='NUMERIC'}", "createdAt": "${now}",
                           "description": f"Agent {AGENT['name']} ({AGENT['userId']}) changed the charge limits of {EV}: AC 80 % to @AC@ %, DC 90 % to @DC@ %."}
    charge_t = dumps(charge).replace('"@AC@"', ac).replace('"@DC@"', dc).replace("@AC@", ac).replace("@DC@", dc)
    out = [
        T("info", "GET", rx("/care/api/info"), body=info, status=200, ctype="application/json"),
        T("sign in", "POST", rx("/care/api/session"), body=signed, status=200, ctype="application/json", resp_headers=set_ck, body_json=login),
        T("sign in refused", "POST", rx("/care/api/session"), rec_=r("signin-401"), prio=8),
        T("session", "GET", rx("/care/api/session"), body=session, status=200, ctype="application/json", headers=ck),
        T("sign out", "DELETE", rx("/care/api/session"), status=204, resp_headers=clear_ck),
        T("search email", "GET", rx("/care/api/customers"), rec_=r("search-email"), headers=ck, query=[("q", "matches", r"(?i)alex\.rivera@drivelink\.test")]),
        T("search vin", "GET", rx("/care/api/customers"), rec_=r("search-vin"), headers=ck, query=[("q", "matches", f"(?i){EV}")]),
        T("search text", "GET", rx("/care/api/customers"), rec_=r("search-text"), headers=ck, prio=6, query=[("q", "matches", "(?i).*(alex|rivera).*")]),
        T("search no match", "GET", rx("/care/api/customers"), rec_=r("search-empty"), headers=ck, prio=8,
          repl=[('"query":"nobody-zzz"', '"query":"${request.query.q}"')]),
        T("customer 360", "GET", rx("/care/api/customers/usr-1001"), rec_=r("customer360"), headers=ck),
        T("customer unknown", "GET", r"^/care/api/customers/[^/?]+(\?.*)?$", rec_=r("customer360-404"), headers=ck, prio=8,
          repl=[("usr-unknown", "${request.path.[3]}")]),
        T("log case", "POST", r"^/care/api/customers/[^/?]+/cases(\?.*)?$", body=case, status=201, ctype="application/json", headers=ck),
        T("charge settings", "PUT", rf"^/care/api/vehicles/{vin_p}/charge-settings(\?.*)?$", body=charge_t, status=200, ctype="application/json", headers=ck),
        T("book service", "POST", rf"^/care/api/vehicles/{vin_p}/service-requests(\?.*)?$", status=201, ctype="application/json",
          body={"requestId": f"srq-{RAND12}", "status": "CONFIRMED"}, headers=ck),
    ]
    cmd = r("command-202")["body"]
    for t in COMMAND_TYPES:
        slug = t.lower().replace("_", "-")
        b = {"command": command_body(t),
             "caseNote": cmd["caseNote"] | {"caseNumber": "CS-${randomValue length=6 type='NUMERIC'}", "subject": f"Agent command {t}", "createdAt": "${now}",
                                            "vin": "${request.path.[3]}",
                                            "description": f"Agent {AGENT['name']} ({AGENT['userId']}) sent the {t} command to ${{request.path.[3]}} from the Care Console. Status QUEUED."}}
        out.append(T(f"command {t}", "POST", rf"^/care/api/vehicles/{vin_p}/commands(\?.*)?$", body=b, status=202, ctype="application/json",
                     headers=ck, body_json=[f"[[$.type, equalTo({t})]]"]))
        out.append(T(f"poll {t}", "GET", rf"^/care/api/vehicles/{vin_p}/commands/cmd\-{re.escape(slug)}\-[^/?]+(\?.*)?$", ctype="application/json",
                     body={"commandId": "${request.path.[5]}", "type": t, "status": "SUCCEEDED", "createdAt": "${now}", "updatedAt": "${now}"}, headers=ck))
    # Token twin of each call that needs the session: the same answer for "Authorization: Bearer <token>".
    bearer = [("Authorization", "equals", f"Bearer {SESSION}")]
    out += [dict(t, name=t["name"] + " (token)", request=dict(t["request"], headers=[{"key": k, "matcher": m, "value": v} for k, m, v in bearer]))
            for t in out if [h["key"] for h in t["request"]["headers"]] == ["Cookie"]]
    # No session cookie or token (or an unknown path): 401, as care-bff.
    out += [T(f"no session {m}", m, r"^/care/api/.*$", rec_=r("session-401"), prio=9) for m in ("GET", "POST", "PUT", "DELETE")]
    out += unavailable("care-api", "care-bff")
    # CORS: a console on another origin may call this virtual service. No cookie crosses origins (the token mode
    # sends a header), so "*" is enough. The gateway replaces these headers with its own cors plugin.
    cors = {"Access-Control-Allow-Origin": "*", "Access-Control-Expose-Headers": "X-Correlation-Id"}
    for t in out:
        t["response"]["headers"].update(cors)
    out.append(T("preflight", "OPTIONS", r"^/care/api/.*$", status=204, prio=1, resp_headers=cors | {
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Accept, Authorization, Content-Type, X-Correlation-Id, X-Scenario",
        "Access-Control-Max-Age": "600"}))
    return out


def plan_battery_insights():
    """Contract first: the service does not exist yet, so the answers are the contract examples (not recordings)."""
    ex = lambda n: json.loads((INSIGHTS_EXAMPLES / f"{n}.json").read_text())
    ev = r"^/internal/vehicles/DLEV[A-Z0-9]{13}/battery-insights(\?.*)?$"
    vin = {"vin": "${request.path.[2]}"}
    fresh = {"computedAt": "${now}"}
    js = "application/json"
    scn = lambda name: [("X-Scenario", "equals", name)]
    nf = ex("not-found") | {"correlationId": "rec-1"}
    return [
        T("healthz", "GET", rx("/healthz"), ctype=js, body={"status": "UP", "service": "battery-insights-service", "version": "stand-in", "dependencies": {}}),
        T("insights EV", "GET", ev, ctype=js, body=ex("ready") | vin | fresh),
        T("insights not an EV", "GET", r"^/internal/vehicles/[^/?]+/battery-insights(\?.*)?$", status=404,
          ctype="application/problem+json", body=nf, prio=9),
        T("insights-slow EV", "GET", ev, ctype=js, body=ex("ready") | vin | fresh, prio=2, headers=scn("insights-slow"), delay=(4000, 8000)),
        T("insights-not-ready EV", "GET", ev, status=202, ctype=js, body=ex("computing") | vin, prio=2, headers=scn("insights-not-ready")),
        T("insights-bad-data EV", "GET", ev, ctype=js, body=ex("bad-data") | vin, prio=2, headers=scn("insights-bad-data")),
        T("insights-v2-preview EV", "GET", ev, ctype=js, body=ex("v2-preview") | vin | fresh, prio=2, headers=scn("insights-v2-preview")),
    ] + unavailable("insights", "battery-insights-service")


PLANS = {"identity": plan_identity, "vehicle": plan_vehicle, "charging": plan_charging,
         "aftersales": plan_aftersales, "notification": plan_notification, "care-api": plan_care_api,
         "battery-insights": plan_battery_insights}


def check_plan(target, txns):
    names = [t["name"] for t in txns]
    if len(names) != len(set(names)):
        sys.exit(f"{target}: duplicate transaction names")
    for t in txns:
        re.compile(t["request"]["urlRegex"].replace("(?i)", ""))
        if not 1 <= t["priority"] <= 10:
            sys.exit(f"{target}: priority out of range in {t['name']}")


# ---------------------------------------------------------------- REST

_AUTH = None


def auth():
    global _AUTH
    if _AUTH is None:
        path = Path(os.environ.get("BLAZEMETER_API_KEY") or ROOT / "api-key.json")
        if not path.is_file():
            sys.exit("BLAZEMETER_API_KEY must be the path to a JSON file with 'id' and 'secret'.")
        key = json.loads(path.read_text())
        _AUTH = "Basic " + base64.b64encode(f"{key['id']}:{key['secret']}".encode()).decode()
    return _AUTH


def call(method, path, body=None, retries=5):
    url = path if path.startswith("http") else f"{API}/workspaces/{WORKSPACE}{path}"
    data = json.dumps(body).encode() if body is not None else None
    for attempt in range(retries):
        req = urllib.request.Request(url, data=data, method=method, headers={
            "Authorization": auth(), "Content-Type": "application/json", "Accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                payload = resp.read()
            time.sleep(0.1)
            return json.loads(payload) if payload else None
        except urllib.error.HTTPError as e:
            text = e.read().decode(errors="replace")
            if (e.code == 429 or e.code >= 500) and attempt < retries - 1:
                time.sleep(2 ** attempt)
                continue
            raise ApiError(f"{method} {url.split('?')[0]} -> {e.code}: {text[:1500]}") from None
        except urllib.error.URLError as e:
            if attempt < retries - 1:
                time.sleep(2 ** attempt)
                continue
            raise ApiError(f"{method} {url.split('?')[0]} -> {e.reason}") from None


def paged(path, limit=100):
    out, skip = [], 0
    sep = "&" if "?" in path else "?"
    while True:
        page = call("GET", f"{path}{sep}skip={skip}&limit={limit}")
        result = page.get("result") or []
        out += result
        skip += len(result)
        if not result or skip >= (page.get("total") or 0):
            return out


def dsl(t):
    resp = t["response"]
    ctype = resp["headers"].get("Content-Type") or ""
    return {
        "type": "HTTP",
        "priority": t["priority"],
        "requestDsl": {
            "method": t["request"]["method"],
            "url": {"key": "url", "matcherName": "matches_url", "matchingValue": t["request"]["urlRegex"], "optional": False},
            "headers": [{"key": h["key"], "matcherName": h["matcher"], "matchingValue": h["value"], "optional": False}
                        for h in t["request"]["headers"]],
            "queryParams": [{"key": q["key"], "matcherName": q["matcher"], "matchingValue": q["value"], "optional": False}
                            for q in t["request"].get("query", [])],
            "cookies": [],
            "body": [{"key": "body", "matcherName": "matches_json", "matchingValue": base64.b64encode(v.encode()).decode(),
                      "optional": False} for v in t["request"]["bodyJson"]],
        },
        "responseDsl": {
            "binary": False,
            "status": resp["status"],
            "statusMessage": HTTPStatus(resp["status"]).phrase,
            "headers": [{"name": k, "value": v} for k, v in resp["headers"].items()],
            "contentType": "json" if "json" in ctype else "text",
            "charset": "UTF-8",
            "content": base64.b64encode(resp["body"].encode()).decode(),
            "responseDelay": {"type": "uniform", "lower": resp["delayMs"][0], "upper": resp["delayMs"][1]},
        },
    }


def fingerprint(d):
    req, resp = d.get("requestDsl") or {}, d.get("responseDsl") or {}
    return json.dumps({
        "priority": d.get("priority"), "method": req.get("method"),
        "url": [(req.get("url") or {}).get(k) for k in ("matcherName", "matchingValue")],
        "headers": [[h.get("key"), h.get("matcherName"), h.get("matchingValue")] for h in req.get("headers") or []],
        "query": [[h.get("key"), h.get("matcherName"), h.get("matchingValue")] for h in req.get("queryParams") or []],
        "body": [[b.get("matcherName"), b.get("matchingValue")] for b in req.get("body") or []],
        "status": resp.get("status"),
        "respHeaders": [[h.get("name"), h.get("value")] for h in resp.get("headers") or []],
        "content": resp.get("content") or "",
        "delay": [(resp.get("responseDelay") or {}).get(k) or 0 for k in ("lower", "upper")],
    }, sort_keys=True)


def find_service(name):
    return next((s for s in paged(f"/services?name={name}") if s["name"] == name), None)


def find_vs(name):
    return next((v for v in paged(f"/service-mocks?name={name}") if v["name"] == name), None)


def wait_tracking(tracking):
    uuid = tracking["trackingId"]
    for _ in range(120):
        t = call("GET", f"{API}/trackings/{uuid}")["result"]
        if t["status"] == "FINISHED":
            if t.get("errors"):
                raise ApiError(f"tracking errors: {t['errors']}")
            return t
        time.sleep(5)
    raise ApiError("tracking did not finish")


def wait_running(vs_id):
    for _ in range(120):
        vs = call("GET", f"/service-mocks/{vs_id}")["result"]
        if vs["status"] == "RUNNING":
            return vs
        if vs["status"] == "FAILED":
            raise ApiError(f"virtual service {vs_id} FAILED")
        time.sleep(5)
    raise ApiError(f"virtual service {vs_id} is not RUNNING")


def wait_answers(url):
    """After RUNNING, the endpoint can answer 503 for some seconds (upstreams/README.md)."""
    for _ in range(24):
        try:
            urllib.request.urlopen(urllib.request.Request(url + "/healthz-probe", method="GET"), timeout=30)
            return
        except urllib.error.HTTPError as e:
            if e.code != 503:
                return
        except urllib.error.URLError:
            pass
        time.sleep(5)


def write_secret(key, value):
    lines = SECRETS.read_text().splitlines() if SECRETS.exists() else []
    lines = [ln for ln in lines if not ln.startswith(f"{key}=")] + [f"{key}={value}"]
    SECRETS.write_text("\n".join(lines) + "\n")


def read_secret(key):
    if SECRETS.exists():
        for line in SECRETS.read_text().splitlines():
            if line.startswith(key + "="):
                return line.split("=", 1)[1].strip()
    return None


def apply_target(target, txns):
    name, secret = TARGETS[target]
    service = find_service(name)
    if service is None:
        service = call("POST", "/services", {"name": name, "description": f"DriveLink internal API stand-in (quality-engineering/virtual-services/internal/build.py)"})["result"]
        print(f"[{target}] service {name}: {service['id']} (created)")
    else:
        print(f"[{target}] service {name}: {service['id']} (exists)")
    sid = service["id"]
    existing = {t["name"]: t for t in paged(f"/transactions?serviceId={sid}") if t["name"].startswith(PREFIX)}
    ids, create, updated = {}, [], 0
    for t in txns:
        body = {"name": t["name"], "type": "HTTP", "serviceId": sid, "tags": ["drivelink", "internal"],
                "description": "build.py (quality-engineering/virtual-services/internal)", "dsl": dsl(t)}
        old = existing.get(t["name"])
        if old is None:
            create.append(body)
            continue
        ids[t["name"]] = old["id"]
        if fingerprint(old["dsl"]) != fingerprint(body["dsl"]):
            call("PUT", f"/transactions/{old['id']}", dict(body, id=old["id"]))
            updated += 1
    for i in range(0, len(create), 25):
        for t in call("POST", f"/transactions?serviceId={sid}", {"transactions": create[i:i + 25]})["result"]:
            ids[t["name"]] = t["id"]
    stale = [t["id"] for n, t in existing.items() if n not in ids]
    print(f"[{target}] transactions: {len(create)} created, {updated} updated, {len(txns) - len(create) - updated} unchanged, {len(stale)} stale")
    assignments = {ids[t["name"]]: t["priority"] for t in txns}
    wanted = sorted(({"txnId": i, "priority": p} for i, p in assignments.items()), key=lambda a: a["txnId"])
    vs = find_vs(name)
    changed = bool(create or updated or stale)
    if vs is None:
        vs = call("POST", "/service-mocks", dict(VS_SETTINGS, name=name, serviceId=sid, type="TRANSACTIONAL",
                                                  description="DriveLink internal API stand-in (build.py)",
                                                  mockServiceTransactions=wanted))["result"]
        print(f"[{target}] virtual service {name}: {vs['id']} (created)")
        changed = True
    else:
        vs = call("GET", f"/service-mocks/{vs['id']}")["result"]
        current = {a["txnId"]: a["priority"] for a in vs.get("mockServiceTransactions") or []}
        if current != assignments:
            vs = call("PATCH", f"/service-mocks/{vs['id']}", {"mockServiceTransactions": wanted})["result"]
            changed = True
        print(f"[{target}] virtual service {name}: {vs['id']} (exists, {vs['status']})")
    vs = call("GET", f"/service-mocks/{vs['id']}")["result"]
    current = {a["txnId"]: a["priority"] for a in vs.get("mockServiceTransactions") or []}
    for txn_id, prio in assignments.items():
        if txn_id not in current:
            raise ApiError(f"transaction {txn_id} is not assigned")
        if current[txn_id] != prio:
            call("PATCH", f"/service-mocks/{vs['id']}/transactions/{txn_id}", {"priority": prio})
            changed = True
    for txn_id in stale:
        call("DELETE", f"/transactions/{txn_id}")
    if vs["status"] == "RUNNING" and changed:
        print(f"[{target}] configuring ...")
        wait_tracking(call("GET", f"/service-mocks/{vs['id']}/configure")["result"])
    elif vs["status"] != "RUNNING":
        print(f"[{target}] deploying ...")
        wait_tracking(call("GET", f"/service-mocks/{vs['id']}/deploy")["result"])
    vs = wait_running(vs["id"])
    endpoint = next(e["endpoint"] for e in vs["endpoints"] if e.get("runnerSubType") == "HTTPS").rstrip("/")
    wait_answers(endpoint)
    write_secret(secret, endpoint)
    print(f"[{target}] RUNNING: service {sid}, virtual service {vs['id']}, {len(txns)} transactions. Wrote {secret} (not printed).")


# ---------------------------------------------------------------- commands

def build_all(only):
    plans = {}
    for target in only:
        txns = PLANS[target]()
        check_plan(target, txns)
        plans[target] = txns
    return plans


def cmd_plan(only):
    plans = build_all(only)
    out = {}
    for target, txns in plans.items():
        rows = []
        for t in txns:
            t = json.loads(json.dumps(t))
            if "accessToken" in t["response"]["body"]:
                t["response"]["body"] = "<agent token, made by build.py at apply time>"
            rows.append(t)
        out[target] = {"service": TARGETS[target][0], "secret": TARGETS[target][1], "transactions": rows}
    (HERE / "transactions.json").write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n")
    for target, txns in plans.items():
        print(f"{target}: {len(txns)} transactions")
    print("Wrote transactions.json")
    return plans


def cmd_apply(only):
    plans = cmd_plan(list(TARGETS))
    for target in only:
        apply_target(target, plans[target])


def cmd_status(only):
    for target in only:
        name, secret = TARGETS[target]
        s, v = find_service(name), find_vs(name)
        n = len(paged(f"/transactions?serviceId={s['id']}")) if s else 0
        print(f"{target:13} service {s['id'] if s else '-':>8}  vs {v['id'] if v else '-':>8}  {v['status'] if v else 'none':10} "
              f"{n:3} transactions  {secret} {'set' if read_secret(secret) else 'not set'}")


def cmd_stop(only):
    for target in only:
        v = find_vs(TARGETS[target][0])
        if v and v["status"] == "RUNNING":
            wait_tracking(call("GET", f"/service-mocks/{v['id']}/stop")["result"])
            print(f"{target}: stopped")
        else:
            print(f"{target}: {v['status'] if v else 'none'}")


def cmd_test(pytest_args):
    env = dict(os.environ)
    for target, (_, secret) in TARGETS.items():
        url = read_secret(secret)
        if url:
            env[target.upper().replace("-", "_") + "_URL"] = url
    env["EXPECT_SCENARIOS"] = "1"
    env["ALLOW_WRITES"] = "1"  # the virtual services keep no state
    return subprocess.call([sys.executable, "-m", "pytest", str(HERE / "conformance"), *pytest_args], env=env)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0], formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__)
    ap.add_argument("command", choices=["plan", "apply", "status", "stop", "test"])
    ap.add_argument("--only", action="append", choices=list(TARGETS), help="one target (repeat for more)")
    args, rest = ap.parse_known_args()
    only = args.only or list(TARGETS)
    try:
        if args.command == "plan":
            cmd_plan(only)
        elif args.command == "apply":
            cmd_apply(only)
        elif args.command == "status":
            cmd_status(only)
        elif args.command == "stop":
            cmd_stop(only)
        elif args.command == "test":
            sys.exit(cmd_test(rest))
    except ApiError as e:
        sys.exit(f"error: {e}")


if __name__ == "__main__":
    main()
