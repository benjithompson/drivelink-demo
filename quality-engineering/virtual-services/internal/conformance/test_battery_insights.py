"""Contract of battery-insights-service (vehicle-data/contracts/battery-insights/openapi.yaml).

The service is in development. This suite checks its stand-ins against the contract examples, and later the
service itself:

  BATTERY_INSIGHTS_URL   base URL: the virtual service drivelink-battery-insights, upstream-sim, or the service.
                         The suite is skipped when it is not set.
  INSIGHTS_SCENARIO      X-Scenario for the contract checks (default: none). Set it to insights-v2-preview to
                         see what breaks when the owner team ships version 2 of the contract.

The scenario checks always run: both stand-ins implement every scenario of the contract.
Standard library only (pytest runs it).
"""
import json
import os
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

ROOT = next(d for d in Path(__file__).resolve().parents if (d / ".git").exists())
EXAMPLES = ROOT / "vehicle-data" / "contracts" / "battery-insights" / "examples"
EV, ICE = "DLEV26AURA0000101", "DLGS25SLACE000202"
PACK_EV = "DLEV26CONF0000001"  # an EV that is not in the baseline pack: every EV gets insights
V1_FIELDS = {"vin", "status", "stateOfHealthPct", "fullChargeRangeMi", "rangeConfidence", "degradationPctPerYear",
             "computedAt", "modelVersion"}
CONTRACT_SCENARIO = os.environ.get("INSIGHTS_SCENARIO") or None


def example(name):
    return json.loads((EXAMPLES / f"{name}.json").read_text())


def base():
    url = os.environ.get("BATTERY_INSIGHTS_URL")
    if not url:
        pytest.skip("BATTERY_INSIGHTS_URL is not set")
    return url.rstrip("/")


def get(vin, scenario=None):
    headers = {"accept": "application/json", "x-correlation-id": "conf-1", "x-caller": "care-bff"}
    if scenario:
        headers["x-scenario"] = scenario
    req = urllib.request.Request(f"{base()}/internal/vehicles/{vin}/battery-insights", headers=headers)
    started = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=45) as r:
            status, text, ctype = r.status, r.read().decode(), r.headers.get("content-type") or ""
    except urllib.error.HTTPError as e:
        status, text, ctype = e.code, e.read().decode(), e.headers.get("content-type") or ""
    body = json.loads(text) if text and "json" in ctype else text
    return status, body, time.monotonic() - started


def ts(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def assert_v1(body, vin):
    """What a consumer of version 1 needs: every field, the right types, values that are possible."""
    assert isinstance(body, dict), body
    assert V1_FIELDS <= set(body), f"missing fields: {sorted(V1_FIELDS - set(body))}"
    assert body["vin"] == vin and body["status"] == "READY"
    assert 0 <= body["stateOfHealthPct"] <= 100
    assert 0 <= body["fullChargeRangeMi"] <= 1000
    assert body["rangeConfidence"] in ("LOW", "MEDIUM", "HIGH")
    assert 0 <= body["degradationPctPerYear"] <= 100
    assert isinstance(body["modelVersion"], str) and body["modelVersion"]


def problem(body, status, code):
    assert isinstance(body, dict), body
    assert body["status"] == status and body["code"] == code and body["correlationId"] == "conf-1"


# ------------------------------------------------------------------ the contract (version 1)

@pytest.mark.parametrize("vin", [EV, PACK_EV])
def test_ev_gets_v1_insights(vin):
    s, body, _ = get(vin, CONTRACT_SCENARIO)
    assert s == 200
    assert_v1(body, vin)
    keep = lambda d: {k: v for k, v in d.items() if k not in ("vin", "computedAt")}
    assert keep(body) == keep(example("ready"))
    # Fresh values: the stand-ins give the time of the answer.
    assert abs(datetime.now(timezone.utc) - ts(body["computedAt"])) < timedelta(days=1)


def test_ice_has_no_insights():
    s, body, _ = get(ICE)
    assert s == 404
    problem(body, 404, "NOT_FOUND")


# ------------------------------------------------------------------ scenarios

def test_unavailable():
    s, body, _ = get(EV, "insights-unavailable")
    assert s == 503
    problem(body, 503, "UNAVAILABLE")


def test_slow():
    s, body, seconds = get(EV, "insights-slow")
    assert s == 200 and seconds >= 3.5, f"answer after {seconds:.1f} s"
    assert_v1(body, EV)


def test_not_ready():
    s, body, _ = get(EV, "insights-not-ready")
    assert s == 202 and body == example("computing")


def test_bad_data_is_not_possible():
    s, body, _ = get(EV, "insights-bad-data")
    assert s == 200 and body == example("bad-data")
    # The scenario exists to send values that version 1 forbids. A consumer must reject them.
    with pytest.raises(AssertionError):
        assert_v1(body, EV)


def test_v2_preview_breaks_v1_consumers():
    s, body, _ = get(EV, "insights-v2-preview")
    assert s == 200
    assert {"sohPct", "fullChargeRangeKm"} <= set(body)
    assert not {"stateOfHealthPct", "fullChargeRangeMi"} & set(body)
