"""battery-insights-service stand-in: the answers of each scenario (vehicle-data/contracts/battery-insights/)."""
import json
from pathlib import Path

import pytest

EXAMPLES = Path(__file__).resolve().parents[4] / "vehicle-data" / "contracts" / "battery-insights" / "examples"
EV, ICE = "DLEV26AURA0000101", "DLGS25SLACE000202"
PATH = "/internal/vehicles/{}/battery-insights"


def example(name):
    return json.loads((EXAMPLES / f"{name}.json").read_text())


def get(client, vin, scenario=None):
    return client.get(PATH.format(vin), headers={"X-Scenario": scenario} if scenario else {})


def same_except(body, ex, *keys):
    drop = lambda d: {k: v for k, v in d.items() if k not in keys}
    assert drop(body) == drop(ex)


def test_ready(client, vin):
    r = get(client, vin)
    assert r.status_code == 200
    body = r.json()
    assert body["vin"] == vin and body["computedAt"].endswith("Z")
    same_except(body, example("ready"), "vin", "computedAt")


def test_ice_and_unknown_are_404(client):
    for v in (ICE, "not-a-vin"):
        r = get(client, v)
        assert r.status_code == 404 and r.json()["code"] == "NOT_FOUND"


def test_unavailable(client):
    r = get(client, EV, "insights-unavailable")
    assert r.status_code == 503 and r.json()["code"] == "UNAVAILABLE"


def test_not_ready(client):
    r = get(client, EV, "insights-not-ready")
    assert r.status_code == 202 and r.json() == example("computing")


def test_bad_data(client):
    r = get(client, EV, "insights-bad-data")
    assert r.status_code == 200 and r.json() == example("bad-data")


def test_v2_preview(client):
    r = get(client, EV, "insights-v2-preview")
    assert r.status_code == 200
    same_except(r.json(), example("v2-preview"), "computedAt")


def test_slow_gives_the_default_answer(client):
    r = get(client, EV, "insights-slow")
    assert r.status_code == 200
    same_except(r.json(), example("ready"), "computedAt")


@pytest.mark.sim_only
def test_healthz_still_up(client):
    assert client.get("/healthz").json()["status"] == "UP"
