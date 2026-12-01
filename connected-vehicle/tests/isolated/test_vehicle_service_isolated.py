"""Component tests of vehicle-service alone. Owner: Connected Vehicle.

vehicle-service runs with its own Postgres, Redis and Kafka. Its two HTTP neighbors are BlazeMeter
virtual services: drivelink-identity (the PIN lookup) and drivelink-tsp (the car).

  platform/bin/env isolate vehicle-service --port 18091
  ISOLATED_URL=http://localhost:18091 uv run --with pytest pytest connected-vehicle/tests/isolated -q
  platform/bin/env down --name iso-vehicle-service --volumes

Each run enrolls a new car for usr-1001 (the identity virtual service knows that user and PIN 1234),
uses it, and unenrolls it. The tests sign their own customer token with the dev JWT secret, which
platform/bin/env isolate sets. Standard library only (pytest runs it).
"""
import base64
import hashlib
import hmac
import json
import os
import secrets
import time
import urllib.error
import urllib.request

import pytest

URL = os.environ.get("ISOLATED_URL", "").rstrip("/")
JWT_SECRET = os.environ.get("JWT_SECRET", "dev-only-change-me")
pytestmark = pytest.mark.skipif(not URL, reason="ISOLATED_URL is not set (platform/bin/env isolate vehicle-service)")
USER, PIN = "usr-1001", "1234"
ALPHABET = "23456789ABCDEFGHJKMNPRSTUVWXYZ"


def token(sub=USER):
    enc = lambda o: base64.urlsafe_b64encode(json.dumps(o, separators=(",", ":")).encode()).rstrip(b"=").decode()
    now = int(time.time())
    head = enc({"alg": "HS256", "typ": "JWT"}) + "." + enc({
        "iss": "drivelink-identity", "aud": "drivelink", "sub": sub, "email": "alex.rivera@drivelink.test",
        "name": "Alex Rivera", "role": "CUSTOMER", "iat": now, "exp": now + 900, "jti": secrets.token_hex(8)})
    sig = base64.urlsafe_b64encode(hmac.new(JWT_SECRET.encode(), head.encode(), hashlib.sha256).digest()).rstrip(b"=").decode()
    return f"{head}.{sig}"


def call(method, path, body=None, headers=None):
    h = {"accept": "application/json", "x-caller": "component-test", **(headers or {})}
    data = None
    if body is not None:
        h["content-type"] = "application/json"
        data = json.dumps(body).encode()
    req = urllib.request.Request(URL + path, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            status, text = r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        status, text = e.code, e.read().decode()
    return status, (json.loads(text) if text else None)


def as_customer(extra=None):
    return {"authorization": f"Bearer {token()}", **(extra or {})}


@pytest.fixture(scope="module")
def vin():
    v = "DLEV26" + "".join(secrets.choice(ALPHABET) for _ in range(6)) + "00001"
    s, body = call("POST", "/internal/vehicles", {
        "vin": v, "ownerUserId": USER, "model": "Aurora EV", "trim": "Isolated test", "year": 2026, "color": "Glacier Blue",
        "powertrain": "EV", "nickname": "Iso", "imageKey": "crossover-glacier-blue",
        "initialState": {"locked": True, "batteryPct": 64, "rangeMi": 201, "odometerMi": 1200, "lat": 47.61, "lon": -122.33}})
    assert s == 201, body
    yield v
    call("DELETE", f"/internal/vehicles/{v}")


def poll(command_id, headers):
    for _ in range(20):
        s, c = call("GET", f"/v1/commands/{command_id}", headers=headers)
        assert s == 200, c
        if c["status"] not in ("QUEUED", "PENDING"):
            return c
        time.sleep(0.5)
    return c


def test_status_comes_from_the_tsp(vin):
    s, st = call("GET", f"/v1/vehicles/{vin}/status", headers=as_customer())
    assert s == 200 and st["vin"] == vin and st["locked"] is True and st["batteryPct"] == 64


def test_unlock_with_the_pin_from_identity(vin):
    s, c = call("POST", f"/v1/vehicles/{vin}/commands", {"type": "UNLOCK", "pin": PIN}, as_customer())
    assert s == 202, c
    assert poll(c["commandId"], as_customer())["status"] == "SUCCEEDED"
    # vehicle-service caches the status for 5 s per X-Scenario value (src/cache.js). A new value reads the TSP again.
    s, st = call("GET", f"/v1/vehicles/{vin}/status", headers=as_customer({"x-scenario": "fresh-read"}))
    assert s == 200 and st["locked"] is False


def test_wrong_pin_is_403(vin):
    s, c = call("POST", f"/v1/vehicles/{vin}/commands", {"type": "LOCK", "pin": "9999"}, as_customer())
    assert s == 403 and c["code"] == "INVALID_PIN"


def test_vehicle_offline_is_409(vin):
    s, c = call("POST", f"/v1/vehicles/{vin}/commands", {"type": "LOCK", "pin": PIN}, as_customer({"x-scenario": "vehicle-offline"}))
    assert s == 409 and c["code"] == "VEHICLE_OFFLINE"


def test_command_fails_at_the_tsp(vin):
    h = as_customer({"x-scenario": "command-fails"})
    s, c = call("POST", f"/v1/vehicles/{vin}/commands", {"type": "LOCK", "pin": PIN}, h)
    assert s == 202, c
    assert poll(c["commandId"], h)["status"] == "FAILED"


def test_other_users_car_is_404(vin):
    s, c = call("GET", f"/v1/vehicles/{vin}/status", headers={"authorization": f"Bearer {token('usr-someone-else')}"})
    assert s == 404 and c["code"] == "NOT_FOUND"
