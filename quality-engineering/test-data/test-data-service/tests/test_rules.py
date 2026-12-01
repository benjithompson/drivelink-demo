"""Unit tests: id rules, templates, baseline plan, count matching, CSV export."""

import csv
import io
import random
import re

import pytest

from app import ids
from app.baseline import baseline_plan
from app.main import CSV_COLUMNS, export_csv
from app.provisioner import manifest_customers, pick_count
from app.templates import TEMPLATES, RequestError, build_plan, expected_counts, normalize_request

VIN_PATTERN = re.compile(r"^[A-HJ-NPR-Z0-9]{17}$")  # public contract, schema Vin


def test_pack_id_rule():
    for _ in range(500):
        pid = ids.new_pack_id()
        assert re.fullmatch(r"pk-[23456789abcdefghjkmnpqrstuvwxyz]{6}", pid)
        assert "q" not in pid  # see ids.PACK_ALPHABET
        assert ids.is_pack_id(pid)
    assert ids.is_pack_id("baseline")
    assert not ids.is_pack_id("pk-ABCDEF") and not ids.is_pack_id("../etc")


def test_email_password_pin():
    assert ids.email("pk-7f3k2m", 1) == "pk-7f3k2m.u01@drivelink.test"
    assert ids.email("pk-7f3k2m", 120) == "pk-7f3k2m.u120@drivelink.test"
    for _ in range(200):
        pw = ids.password()
        assert len(pw) == 12 and pw.isalnum()
        assert any(c.isupper() for c in pw) and any(c.islower() for c in pw) and any(c.isdigit() for c in pw)
        pin = ids.pin()
        assert len(pin) == 4 and pin.isdigit()


def test_vin_rule():
    assert ids.vin("pk-7f3k2m", "EV", 1) == "DLEV267F3K2M00001"
    assert ids.vin("pk-7f3k2m", "ICE", 12) == "DLGS267F3K2M00012"
    for _ in range(500):
        pid = ids.new_pack_id()
        for pt in ("EV", "ICE"):
            v = ids.vin(pid, pt, random.randint(1, 99999))
            assert len(v) == 17 and VIN_PATTERN.match(v), v
    with pytest.raises(ValueError):
        ids.vin("pk-7f3k2m", "EV", 100000)


def test_defaults_per_template():
    assert normalize_request({"template": "ev-owner"}) == {
        "template": "ev-owner", "customers": 1, "vehiclesPerCustomer": 1, "tripsPerVehicle": 5,
        "ttlMinutes": 120, "label": None}
    assert normalize_request({"template": "two-car-household"})["vehiclesPerCustomer"] == 2
    assert normalize_request({"template": "fleet", "customers": 500})["customers"] == 500
    assert normalize_request({"template": "agent"})["vehiclesPerCustomer"] == 0


@pytest.mark.parametrize("body", [
    {}, {"template": "nope"}, {"template": "fleet", "customers": 501}, {"template": "fleet", "customers": 0},
    {"template": "ev-owner", "customers": "2"}, {"template": "two-car-household", "vehiclesPerCustomer": 3},
    {"template": "ev-owner", "ttlMinutes": 1}, {"template": "ev-owner", "tripsPerVehicle": 99},
    {"template": "ev-owner", "label": 5}, [1, 2],
])
def test_bad_requests(body):
    with pytest.raises(RequestError):
        normalize_request(body)


@pytest.mark.parametrize("name,powertrains", [
    ("ev-owner", ["EV"]), ("ice-owner", ["ICE"]), ("two-car-household", ["EV", "ICE"]), ("fleet", ["EV"]),
    ("agent", []),
])
def test_plan_shapes(name, powertrains):
    req = normalize_request({"template": name, "customers": 3 if name != "agent" else 1})
    plan = build_plan("pk-abc234", req, random.Random(7))
    assert len({c["password"] for c in plan["customers"]}) == 1  # one password per pack
    vins = []
    for i, c in enumerate(plan["customers"], start=1):
        assert c["email"] == f"pk-abc234.u{i:02d}@drivelink.test"
        assert c["role"] == ("AGENT" if name == "agent" else "CUSTOMER")
        assert [v["powertrain"] for v in c["vehicles"]] == powertrains
        for v in c["vehicles"]:
            vins.append(v["vin"])
            assert v["vin"].startswith("DLEV26ABC234" if v["powertrain"] == "EV" else "DLGS26ABC234")
            assert v["model"] in (("Aurora EV", "Lumen EV") if v["powertrain"] == "EV" else ("Solace", "Solace Cross"))
            assert re.fullmatch(r"(crossover|sedan)-[a-z]+-[a-z]+", v["imageKey"])
            assert v["trips"] == 5 and v["nickname"] and v["trim"] and v["year"] >= 2024
            st = v["initialState"]
            assert ("batteryPct" in st) == (v["powertrain"] == "EV") and ("fuelPct" in st) == (v["powertrain"] == "ICE")
            assert 0 < st["odometerMi"] <= 80000 and st["rangeMi"] > 0
    assert len(vins) == len(set(vins))
    assert [int(v[-5:]) for v in vins] == list(range(1, len(vins) + 1))


def test_expected_counts():
    plan = build_plan("pk-abc234", normalize_request({"template": "two-car-household", "customers": 2}))
    assert expected_counts(plan) == {"identity": {"customers": 2}, "vehicle": {"vehicles": 4},
                                     "charging": {"chargeSettings": 2}, "aftersales": {"maintenance": 4},
                                     "notification": {"alerts": 0}}


def test_baseline_plan_matches_contract():
    plan = baseline_plan()
    alex, agent = plan["customers"]
    assert (alex["userId"], alex["email"], alex["password"], alex["pin"], alex["name"]) == (
        "usr-1001", "alex.rivera@drivelink.test", "demo-password", "1234", "Alex Rivera")
    assert [v["vin"] for v in alex["vehicles"]] == ["DLEV26AURA0000101", "DLGS25SLACE000202"]
    assert [v["model"] for v in alex["vehicles"]] == ["Aurora EV", "Solace"]
    assert (agent["email"], agent["password"], agent["role"]) == ("agent@drivelink.test", "care-demo", "AGENT")
    assert [a["id"] for a in plan["alerts"]] == ["alr-901", "alr-900"]
    assert all(a["userId"] == "usr-1001" for a in plan["alerts"])
    assert expected_counts(plan)["charging"] == {"chargeSettings": 1}
    assert expected_counts(plan)["notification"] == {"alerts": 2}


@pytest.mark.parametrize("counts,entity,expected", [
    ({"chargeSettings": 2, "climatePresets": 2}, "chargeSettings", 2),
    ({"charge_settings": 1}, "chargeSettings", 1),
    ({"maintenanceRecords": 3, "serviceRequests": 0}, "maintenance", 3),
    ({"users": 4, "crmContacts": 4}, "customers", 4),
    ({"rows": 5}, "vehicles", 5),          # one key: take it
    ({}, "alerts", 0),                     # nothing stored yet
    ({"a": 1, "b": 2}, "maintenance", None),
    (None, "alerts", None),
])
def test_pick_count(counts, entity, expected):
    assert pick_count(counts, entity) == expected


def test_csv_export():
    plan = build_plan("pk-abc234", normalize_request({"template": "two-car-household"}))
    for c in plan["customers"]:
        c["userId"], c["crmContactId"] = "usr-x", "C-usr-x"
    rec = {"pack_id": "pk-abc234", "manifest": {"customers": manifest_customers(plan)}}
    rows = list(csv.DictReader(io.StringIO(export_csv(rec))))
    assert len(rows) == 2 and tuple(rows[0].keys()) == CSV_COLUMNS
    assert {r["powertrain"] for r in rows} == {"EV", "ICE"}
    assert all(r["packId"] == "pk-abc234" and r["crmContactId"] == "C-usr-x" for r in rows)


def test_templates_listed():
    assert set(TEMPLATES) == {"ev-owner", "ice-owner", "two-car-household", "fleet", "agent"}
    for t in TEMPLATES.values():
        d = t.describe()
        assert d["name"] and d["defaults"]["ttlMinutes"] == 120


def test_openapi_covers_routes():
    from pathlib import Path

    import yaml

    from app.main import create_app

    spec = yaml.safe_load((Path(__file__).resolve().parent.parent / "openapi.yaml").read_text())
    documented = {(p, m.upper()) for p, ops in spec["paths"].items() for m in ops if m in ("get", "post", "delete")}
    prefix = "/qe/test-data/v1"
    routes = {(r.path.removeprefix(prefix).replace("{pack_id}", "{packId}"), m) for r in create_app().routes if getattr(r, "path", "").startswith(prefix)
              for m in r.methods}
    assert routes <= documented, routes - documented
