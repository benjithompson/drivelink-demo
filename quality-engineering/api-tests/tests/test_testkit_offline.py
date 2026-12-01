"""Unit tests of the manifest reader. Need no environment."""
from __future__ import annotations

import pytest

from testkit import PackError, parse_manifest

pytestmark = pytest.mark.offline

NESTED = {
    "packId": "pk-7f3k2q", "status": "READY", "template": "two-car-household",
    "customers": [{
        "userId": "usr-1", "email": "pk-7f3k2q.u01@drivelink.test", "password": "p" * 12, "pin": "0042",
        "name": "Pat Example", "role": "CUSTOMER", "crmContactId": "C-usr-1",
        "vehicles": [{"vin": "DLEV267F3K2Q00001", "powertrain": "EV", "nickname": "Aurora"},
                     {"vin": "DLGS267F3K2Q00002", "powertrain": "ICE", "nickname": "Solace"}]}],
}

FLAT = {
    "packId": "pk-7f3k2q", "status": "READY",
    "manifest": {
        "password": "shared-pass1",
        "users": [{"id": "usr-1", "email": "a@drivelink.test", "pin": 42}],
        "vehicles": [{"vin": "DLEV267F3K2Q00001", "powertrain": "EV", "ownerUserId": "usr-1"}],
        "agents": [{"userId": "usr-2", "email": "agent@drivelink.test", "password": "x"}],
    },
}


def test_nested_layout():
    pack = parse_manifest(NESTED)
    assert pack.pack_id == "pk-7f3k2q" and pack.status == "READY"
    customer = pack.customers[0]
    assert customer.vehicle("EV").vin == "DLEV267F3K2Q00001"
    assert customer.vehicle("ICE").nickname == "Solace"
    assert customer.pin == "0042"
    assert pack.vins == ["DLEV267F3K2Q00001", "DLGS267F3K2Q00002"]
    assert pack.agents == []


def test_flat_layout_with_agents():
    pack = parse_manifest(FLAT)
    assert [c.user_id for c in pack.customers] == ["usr-1"]
    assert pack.customers[0].password == "shared-pass1"
    assert pack.customers[0].vehicles[0].is_ev
    assert pack.customers[0].pin == "0042"
    assert [a.email for a in pack.agents] == ["agent@drivelink.test"]


def test_password_is_not_in_the_repr():
    assert "p" * 12 not in repr(parse_manifest(NESTED))


def test_no_pack_id_is_an_error():
    with pytest.raises(PackError):
        parse_manifest({"status": "READY"})
