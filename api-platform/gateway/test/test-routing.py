#!/usr/bin/env python3
"""Owner: API Platform team.

Routing test of the gateway image. It needs Docker and Python 3 (standard library only).

The test starts one dummy echo backend (test/echo-server.py) on a private Docker network. The
backend has the network aliases of all service hosts and of a fake virtual service, so each answer
tells which upstream host got the request and with which path. Then the test starts the gateway once
per mode and checks the routes, the JWT check, the key check, the correlation id and the problem
shape of gateway errors. It removes all containers and the network at the end.

    api-platform/gateway/test/test-routing.py                # build the image, run all cases
    api-platform/gateway/test/test-routing.py --no-build --port 17610 --case services
"""
import argparse
import base64
import hashlib
import hmac
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
GATEWAY_DIR = os.path.dirname(HERE)
JWT_SECRET = "routing-test-secret"
TEST_DATA_KEY = "routing-test-key"
VIN = "DLEV26AURA0000101"
SERVICE_HOSTS = ["identity-service", "vehicle-service", "charging-service", "aftersales-service",
                 "notification-service", "care-bff", "care-console-next", "test-data-service"]
VIRTUAL_HOST = "mobile-api-virtual"
CARE_VIRTUAL_HOST = "care-api-virtual"

# (group, method, path, owner host, route name in services mode)
ROUTES = [
    ("auth", "POST", "/v1/auth/token", "identity-service", "auth-token"),
    ("auth", "POST", "/v1/auth/refresh", "identity-service", "auth-token"),
    ("auth", "GET", "/v1/me", "identity-service", "me"),
    ("vehicles", "GET", "/v1/vehicles", "vehicle-service", "vehicles"),
    ("vehicles", "GET", f"/v1/vehicles/{VIN}/status", "vehicle-service", "vehicles"),
    ("vehicles", "POST", f"/v1/vehicles/{VIN}/commands", "vehicle-service", "vehicles"),
    ("vehicles", "GET", f"/v1/vehicles/{VIN}/location", "vehicle-service", "vehicles"),
    ("vehicles", "GET", f"/v1/vehicles/{VIN}/trips", "vehicle-service", "vehicles"),
    ("vehicles", "GET", "/v1/commands/cmd-123", "vehicle-service", "vehicles"),
    ("charging", "GET", f"/v1/vehicles/{VIN}/charge-settings", "charging-service", "charging"),
    ("charging", "PUT", f"/v1/vehicles/{VIN}/charge-settings", "charging-service", "charging"),
    ("charging", "GET", f"/v1/vehicles/{VIN}/climate-presets", "charging-service", "charging"),
    ("aftersales", "GET", f"/v1/vehicles/{VIN}/maintenance", "aftersales-service", "aftersales"),
    ("aftersales", "POST", f"/v1/vehicles/{VIN}/service-requests", "aftersales-service", "aftersales"),
    ("alerts", "GET", "/v1/alerts", "notification-service", "alerts"),
    ("alerts", "POST", "/v1/alerts/alr-1/read", "notification-service", "alerts"),
]
NO_JWT_ROUTES = {"auth-token"}


def b64url(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def make_token(secret=JWT_SECRET, exp_offset=3600, iss="drivelink-identity"):
    now = int(time.time())
    header = b64url(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    claims = {"iss": iss, "aud": "drivelink", "sub": "usr-1001", "email": "alex.rivera@drivelink.test",
              "name": "Alex Rivera", "role": "CUSTOMER", "iat": now, "exp": now + exp_offset,
              "jti": str(uuid.uuid4())}
    payload = b64url(json.dumps(claims).encode())
    sig = hmac.new(secret.encode(), f"{header}.{payload}".encode(), hashlib.sha256).digest()
    return f"{header}.{payload}.{b64url(sig)}"


class Result:
    def __init__(self):
        self.passed = 0
        self.failed = []

    def check(self, name, ok, info=""):
        if ok:
            self.passed += 1
            print(f"  PASS  {name}")
        else:
            self.failed.append(name)
            print(f"  FAIL  {name}  {info}")


def docker(*args, check=True, capture=True):
    proc = subprocess.run(["docker", *args], text=True,
                          stdout=subprocess.PIPE if capture else None,
                          stderr=subprocess.PIPE if capture else None)
    if check and proc.returncode != 0:
        raise RuntimeError(f"docker {' '.join(args)} failed: {proc.stderr.strip()}")
    return proc


def http(base, method, path, headers=None, body=None):
    data = None
    if body is not None:
        data = json.dumps(body).encode()
    elif method in ("POST", "PUT", "PATCH"):
        data = b"{}"
    req = urllib.request.Request(base + path, method=method, data=data, headers=headers or {})
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            raw = resp.read()
            status, hdrs = resp.status, resp.headers
    except urllib.error.HTTPError as err:
        raw, status, hdrs = err.read(), err.code, err.headers
    try:
        parsed = json.loads(raw) if raw else None
    except ValueError:
        parsed = None
    return status, hdrs, parsed, raw


def wait_ready(base, container, timeout=40):
    deadline = time.time() + timeout
    while time.time() < deadline:
        state = docker("inspect", "-f", "{{.State.Running}}", container, check=False).stdout.strip()
        if state == "false":
            return False
        try:
            status, _, _, _ = http(base, "GET", "/v1/health")
            if status == 200:
                return True
        except Exception:
            pass
        time.sleep(0.5)
    return False


def start_gateway(image, network, port, env):
    name = f"dl-gw-test-{uuid.uuid4().hex[:8]}"
    args = ["run", "-d", "--name", name, "--network", network, "-p", f"127.0.0.1:{port}:8000"]
    base_env = {"JWT_SECRET": JWT_SECRET, "TEST_DATA_KEY": TEST_DATA_KEY}
    base_env.update(env)
    for key, value in base_env.items():
        args += ["-e", f"{key}={value}"]
    docker(*args, image)
    return name


def check_problem(r, label, status, hdrs, body, want_status, want_code):
    r.check(f"{label}: status {want_status}", status == want_status, f"got {status}")
    ctype = hdrs.get("Content-Type", "")
    r.check(f"{label}: content type problem+json", ctype.startswith("application/problem+json"), ctype)
    ok = isinstance(body, dict) and body.get("code") == want_code and body.get("status") == want_status \
        and all(k in body for k in ("type", "title", "detail", "correlationId"))
    r.check(f"{label}: problem body code {want_code}", ok, json.dumps(body))
    if isinstance(body, dict):
        r.check(f"{label}: correlationId equals X-Correlation-Id",
                body.get("correlationId") and body.get("correlationId") == hdrs.get("X-Correlation-Id"),
                f"{body.get('correlationId')} vs {hdrs.get('X-Correlation-Id')}")


def check_route(r, base, method, path, want_host, want_route, token=None):
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    status, hdrs, body, raw = http(base, method, path, headers)
    label = f"{method} {path}"
    ok = status == 200 and isinstance(body, dict) and body.get("host", "").split(":")[0] == want_host \
        and body.get("path") == path and hdrs.get("X-Gateway-Route") == want_route
    r.check(f"{label} -> {want_host} (route {want_route}, path kept)", ok,
            f"status={status} route={hdrs.get('X-Gateway-Route')} body={raw[:200]!r}")


def case_common(r, base):
    status, hdrs, body, _ = http(base, "GET", "/v1/health")
    r.check("GET /v1/health: gateway answer", status == 200 and body ==
            {"status": "UP", "version": "1.0.0", "service": "drivelink-gateway"}, f"{status} {body}")
    r.check("GET /v1/health: X-Gateway-Route health", hdrs.get("X-Gateway-Route") == "health")
    r.check("GET /v1/health: X-Correlation-Id made", bool(hdrs.get("X-Correlation-Id")))

    # Test data management: key auth.
    path = "/qe/test-data/v1/packs/baseline"
    status, hdrs, body, _ = http(base, "GET", path)
    check_problem(r, "GET /qe/test-data without key", status, hdrs, body, 401, "INVALID_CREDENTIALS")
    status, hdrs, body, _ = http(base, "GET", path, {"X-Test-Data-Key": "wrong"})
    r.check("GET /qe/test-data with a wrong key: 401", status == 401, f"got {status}")
    r.check("GET /qe/test-data with a wrong key: detail names the key",
            isinstance(body, dict) and body.get("detail") == "The X-Test-Data-Key is not valid.", json.dumps(body))
    status, hdrs, body, _ = http(base, "GET", path, {"X-Test-Data-Key": TEST_DATA_KEY})
    r.check("GET /qe/test-data with the key -> test-data-service, path kept",
            status == 200 and body.get("host", "").startswith("test-data-service") and body.get("path") == path,
            f"{status} {body}")
    r.check("GET /qe/test-data: key header reaches the service",
            isinstance(body, dict) and body.get("headers", {}).get("x-test-data-key") == TEST_DATA_KEY)

    # Care Console.
    check_route(r, base, "GET", "/care/", "care-bff", "care")
    check_route(r, base, "POST", "/care/api/session", "care-bff", "care")
    # Care Console 2.0 (next): the longer prefix /care/next wins over /care. The API stays on care-bff.
    check_route(r, base, "GET", "/care/next/", "care-console-next", "care-next")
    check_route(r, base, "GET", "/care/next/customers/usr-1001", "care-console-next", "care-next")
    check_route(r, base, "GET", "/care/next/assets/index.js", "care-console-next", "care-next")
    check_route(r, base, "GET", "/care/api/info", "care-bff", "care")
    check_route(r, base, "GET", "/care/app.css", "care-bff", "care")
    status, hdrs, _, _ = http(base, "OPTIONS", "/care/api/session",
                              {"Origin": "https://perfecto.example", "Access-Control-Request-Method": "POST"})
    r.check("OPTIONS /care/api/session: CORS preflight answered by the gateway",
            status == 200 and hdrs.get("Access-Control-Allow-Origin") in ("*", "https://perfecto.example"),
            f"{status} {hdrs.get('Access-Control-Allow-Origin')}")

    # Not routed.
    status, hdrs, body, _ = http(base, "GET", "/internal/customers")
    r.check("GET /internal/customers: not routed (404)", status == 404, f"got {status}")
    status, hdrs, body, _ = http(base, "GET", "/v1/unknown")
    r.check("GET /v1/unknown: not routed (404)", status == 404, f"got {status}")


def case_care_virtual(r, base):
    """CARE_API_MODE=virtual: /care/api goes to the Care API virtual service; the console files do not."""
    check_route(r, base, "POST", "/care/api/session", CARE_VIRTUAL_HOST, "care-api-virtual")
    check_route(r, base, "GET", "/care/api/info", CARE_VIRTUAL_HOST, "care-api-virtual")
    check_route(r, base, "GET", "/care/api/customers/usr-1001", CARE_VIRTUAL_HOST, "care-api-virtual")
    check_route(r, base, "GET", "/care/", "care-bff", "care")
    check_route(r, base, "GET", "/care/app.css", "care-bff", "care")
    check_route(r, base, "GET", "/care/next/", "care-console-next", "care-next")
    status, hdrs, _, _ = http(base, "OPTIONS", "/care/api/session",
                              {"Origin": "https://perfecto.example", "Access-Control-Request-Method": "POST"})
    r.check("OPTIONS /care/api/session: CORS preflight answered by the gateway (care API virtual)",
            status == 200 and hdrs.get("Access-Control-Allow-Origin") in ("*", "https://perfecto.example"),
            f"{status} {hdrs.get('Access-Control-Allow-Origin')}")


def case_routes(r, base, virtual_groups):
    token = make_token()
    for group, method, path, owner, route in ROUTES:
        if group in virtual_groups:
            check_route(r, base, method, path, VIRTUAL_HOST, f"{group}-virtual")
        else:
            check_route(r, base, method, path, owner, route, token=token)
            if route not in NO_JWT_ROUTES:
                status, hdrs, body, _ = http(base, method, path)
                r.check(f"{method} {path} without token: 401", status == 401, f"got {status}")


def case_jwt(r, base, path=f"/v1/vehicles/{VIN}/status"):
    status, hdrs, body, _ = http(base, "GET", path)
    check_problem(r, "no token", status, hdrs, body, 401, "TOKEN_EXPIRED")
    status, hdrs, body, _ = http(base, "GET", path, {"Authorization": f"Bearer {make_token(secret='other')}"})
    check_problem(r, "bad signature", status, hdrs, body, 401, "TOKEN_EXPIRED")
    status, hdrs, body, _ = http(base, "GET", path, {"Authorization": f"Bearer {make_token(exp_offset=-60)}"})
    check_problem(r, "expired token", status, hdrs, body, 401, "TOKEN_EXPIRED")
    status, hdrs, body, _ = http(base, "GET", path, {"Authorization": f"Bearer {make_token(iss='someone-else')}"})
    r.check("unknown issuer: 401", status == 401, f"got {status}")

    cid = f"test-{uuid.uuid4()}"
    status, hdrs, body, _ = http(base, "GET", path, {"Authorization": f"Bearer {make_token()}",
                                                     "X-Correlation-Id": cid, "X-Scenario": "vehicle-offline"})
    r.check("valid token: 200 from vehicle-service", status == 200 and body.get("host", "").startswith("vehicle-service"),
            f"{status} {body}")
    r.check("valid token: path kept", isinstance(body, dict) and body.get("path") == path)
    r.check("valid token: X-Correlation-Id echoed to the client", hdrs.get("X-Correlation-Id") == cid,
            hdrs.get("X-Correlation-Id"))
    r.check("valid token: X-Correlation-Id sent to the service",
            isinstance(body, dict) and body.get("headers", {}).get("x-correlation-id") == cid)
    r.check("valid token: X-Scenario and Authorization sent to the service",
            isinstance(body, dict) and body["headers"].get("x-scenario") == "vehicle-offline"
            and body["headers"].get("authorization", "").startswith("Bearer "))


def case_rate_limit(r, base):
    statuses = []
    last = None
    for _ in range(5):
        last = http(base, "GET", "/v1/health")
        statuses.append(last[0])
    # The start-up wait used one or more requests of this minute already.
    first = statuses.index(429) if 429 in statuses else -1
    r.check("RATE_LIMIT_PER_MINUTE=3: 429 after 3 requests in one minute",
            first >= 1 and all(s == 200 for s in statuses[:first]) and all(s == 429 for s in statuses[first:]),
            str(statuses))
    status, hdrs, body, _ = last
    check_problem(r, "rate limited", status, hdrs, body, 429, "RATE_LIMITED")


def case_bad_config(r, image, network, env, label):
    name = f"dl-gw-test-{uuid.uuid4().hex[:8]}"
    args = ["run", "--name", name, "--network", network, "-e", f"JWT_SECRET={JWT_SECRET}",
            "-e", f"TEST_DATA_KEY={TEST_DATA_KEY}"]
    for key, value in env.items():
        args += ["-e", f"{key}={value}"]
    proc = docker(*args, image, check=False)
    docker("rm", "-f", name, check=False)
    r.check(f"{label}: the gateway does not start", proc.returncode != 0 and "render: error" in proc.stderr,
            proc.stderr.strip()[-200:])


CASES = {
    "services": ({"GATEWAY_MODE": "services"}, set(), True, False),
    "virtual": ({"GATEWAY_MODE": "virtual", "VIRTUAL_MOBILE_API_URL": f"http://{VIRTUAL_HOST}:8080/"},
                {"auth", "vehicles", "charging", "aftersales", "alerts"}, False, False),
    "virtual-groups": ({"GATEWAY_MODE": "virtual", "GATEWAY_VIRTUAL_GROUPS": "vehicles, alerts",
                        "VIRTUAL_MOBILE_API_URL": f"http://{VIRTUAL_HOST}:8080"},
                       {"vehicles", "alerts"}, False, False),
    "rate-limit": ({"GATEWAY_MODE": "services", "RATE_LIMIT_PER_MINUTE": "3"}, set(), False, True),
    "care-api-virtual": ({"GATEWAY_MODE": "services", "CARE_API_MODE": "virtual",
                          "CARE_API_VIRTUAL_URL": f"http://{CARE_VIRTUAL_HOST}:8080/"}, set(), False, False),
}


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[2])
    parser.add_argument("--image", default="drivelink-gateway:test")
    parser.add_argument("--no-build", action="store_true", help="use the image as it is")
    parser.add_argument("--port", type=int, default=17610, help="host port for the gateway (127.0.0.1)")
    parser.add_argument("--echo-image", default="python:3.12-slim")
    parser.add_argument("--case", action="append", choices=list(CASES) + ["bad-config"],
                        help="run only this case (repeatable)")
    args = parser.parse_args()
    cases = args.case or list(CASES) + ["bad-config"]

    if not args.no_build:
        print(f"Build {args.image}")
        docker("build", "-q", "-t", args.image, GATEWAY_DIR)

    run_id = uuid.uuid4().hex[:8]
    network = f"dl-gw-test-{run_id}"
    echo = f"dl-gw-echo-{run_id}"
    started = []
    r = Result()
    docker("network", "create", network)
    try:
        aliases = []
        for host in SERVICE_HOSTS + [VIRTUAL_HOST, CARE_VIRTUAL_HOST]:
            aliases += ["--network-alias", host]
        docker("run", "-d", "--name", echo, "--network", network, *aliases,
               "-v", f"{os.path.join(HERE, 'echo-server.py')}:/echo-server.py:ro",
               args.echo_image, "python", "-u", "/echo-server.py")
        base = f"http://127.0.0.1:{args.port}"
        for case in cases:
            print(f"\nCase {case}")
            if case == "bad-config":
                case_bad_config(r, args.image, network, {"GATEWAY_MODE": "virtual"}, "virtual mode without URL")
                case_bad_config(r, args.image, network, {"GATEWAY_MODE": "virtual", "GATEWAY_VIRTUAL_GROUPS": "billing",
                                                         "VIRTUAL_MOBILE_API_URL": "http://x"}, "unknown group")
                case_bad_config(r, args.image, network, {"GATEWAY_MODE": "mock"}, "unknown mode")
                case_bad_config(r, args.image, network, {"CARE_API_MODE": "virtual"}, "care API virtual without URL")
                case_bad_config(r, args.image, network, {"CARE_API_MODE": "mock"}, "unknown care API mode")
                continue
            env, virtual_groups, with_jwt, rate_limit = CASES[case]
            gw = start_gateway(args.image, network, args.port, env)
            started.append(gw)
            if not wait_ready(base, gw):
                logs = docker("logs", gw, check=False)
                r.check(f"{case}: gateway starts", False, (logs.stdout + logs.stderr)[-1500:])
            elif rate_limit:
                case_rate_limit(r, base)
            elif case == "care-api-virtual":
                case_care_virtual(r, base)
                case_routes(r, base, virtual_groups)
            else:
                case_common(r, base)
                case_routes(r, base, virtual_groups)
                if with_jwt:
                    case_jwt(r, base)
            docker("rm", "-f", gw, check=False)
            started.remove(gw)
    finally:
        for name in started + [echo]:
            docker("rm", "-f", name, check=False)
        docker("network", "rm", network, check=False)

    print(f"\n{r.passed} passed, {len(r.failed)} failed")
    for name in r.failed:
        print(f"  failed: {name}")
    return 1 if r.failed else 0


if __name__ == "__main__":
    sys.exit(main())
