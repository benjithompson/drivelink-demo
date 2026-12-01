"""Client of test-data-service (gateway path /qe/test-data) and a reader for the manifest.

ARCHITECTURE.md section 6 defines the endpoints but not the exact manifest layout.
parse_manifest() accepts the layouts below, so that a small change in test-data-service
does not break every test. The expected layout (the one the README documents) is:

    {"packId": "pk-7f3k2q", "status": "READY", "template": "two-car-household",
     "customers": [{"userId", "email", "password", "pin", "name", "role", "crmContactId",
                    "vehicles": [{"vin", "powertrain", "nickname", "model", ...}]}]}

Also accepted: the manifest under a "manifest" key; "users" instead of "customers";
vehicles in a top-level "vehicles" list with "ownerUserId"; one "password" for the pack;
agents in an "agents" list.
"""
from __future__ import annotations

import time
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any, Iterator

import requests

from .http import describe

PREFIX = "/qe/test-data/v1"
FINAL_PACK_STATES = {"READY", "FAILED", "DELETED", "EXPIRED"}


class PackError(RuntimeError):
    pass


@dataclass
class Vehicle:
    vin: str
    powertrain: str
    nickname: str | None
    raw: dict = field(repr=False, default_factory=dict)

    @property
    def is_ev(self) -> bool:
        return self.powertrain in ("EV", "HYBRID")


@dataclass
class Customer:
    user_id: str
    email: str
    password: str = field(repr=False)
    pin: str | None = field(repr=False)
    name: str | None
    role: str
    crm_contact_id: str | None
    vehicles: list[Vehicle]
    raw: dict = field(repr=False, default_factory=dict)

    def vehicle(self, powertrain: str) -> Vehicle:
        for v in self.vehicles:
            if v.powertrain == powertrain:
                return v
        raise LookupError(f"customer {self.user_id} has no {powertrain} vehicle")


@dataclass
class Pack:
    pack_id: str
    status: str
    template: str | None
    people: list[Customer]
    raw: dict = field(repr=False, default_factory=dict)

    @property
    def customers(self) -> list[Customer]:
        return [p for p in self.people if p.role != "AGENT"]

    @property
    def agents(self) -> list[Customer]:
        return [p for p in self.people if p.role == "AGENT"]

    @property
    def vins(self) -> list[str]:
        return [v.vin for c in self.people for v in c.vehicles]


def _first(d: dict, *keys: str, default: Any = None) -> Any:
    for k in keys:
        if k in d and d[k] is not None:
            return d[k]
    return default


def _vehicle(v: dict) -> Vehicle:
    return Vehicle(vin=v["vin"], powertrain=v.get("powertrain", ""), nickname=v.get("nickname"), raw=v)


def parse_manifest(body: dict) -> Pack:
    outer = body
    m = body.get("manifest") if isinstance(body.get("manifest"), dict) else body
    pack_id = _first(outer, "packId", "id") or _first(m, "packId", "id")
    if not pack_id:
        raise PackError(f"no packId in the answer: {str(body)[:300]}")
    shared_password = _first(m, "password")
    loose_vehicles = m.get("vehicles") or []
    people: list[Customer] = []
    raw_people = list(_first(m, "customers", "users", default=[]))
    raw_people += [dict(a, role=a.get("role", "AGENT")) for a in m.get("agents", [])]
    for c in raw_people:
        user_id = _first(c, "userId", "id")
        vehicles = [_vehicle(v) for v in c.get("vehicles", [])]
        vehicles += [_vehicle(v) for v in loose_vehicles if v.get("ownerUserId") == user_id]
        pin = _first(c, "pin")
        people.append(Customer(
            user_id=user_id, email=c["email"], password=_first(c, "password", default=shared_password),
            pin=(f"{pin:04d}" if isinstance(pin, int) else str(pin)) if pin is not None else None, name=c.get("name"),
            role=c.get("role", "CUSTOMER"), crm_contact_id=c.get("crmContactId"),
            vehicles=vehicles, raw=c))
    return Pack(pack_id=pack_id, status=_first(outer, "status", default=_first(m, "status", default="?")),
                template=_first(outer, "template") or _first(m, "template"), people=people, raw=body)


class TestDataService:
    """Make, read and delete data packs through the gateway (header X-Test-Data-Key)."""

    __test__ = False  # not a pytest test class

    def __init__(self, gateway_url: str, key: str, timeout_s: float = 20.0):
        self.base = gateway_url.rstrip("/") + PREFIX
        self.session = requests.Session()
        self.session.headers.update({"X-Test-Data-Key": key, "Accept": "application/json",
                                     "X-Client-Version": "qe-api-tests/1.0"})
        self.timeout_s = timeout_s

    # ---- raw calls ---------------------------------------------------------------
    def templates(self) -> requests.Response:
        return self.session.get(f"{self.base}/templates", timeout=self.timeout_s)

    def get(self, pack_id: str) -> requests.Response:
        return self.session.get(f"{self.base}/packs/{pack_id}", timeout=self.timeout_s)

    def consistency(self, pack_id: str) -> requests.Response:
        return self.session.get(f"{self.base}/packs/{pack_id}/consistency", timeout=self.timeout_s)

    def export_csv(self, pack_id: str) -> requests.Response:
        return self.session.get(f"{self.base}/packs/{pack_id}/export.csv", timeout=self.timeout_s,
                                headers={"Accept": "text/csv"})

    def delete(self, pack_id: str) -> requests.Response:
        return self.session.delete(f"{self.base}/packs/{pack_id}", timeout=max(self.timeout_s, 60))

    # ---- pack lifecycle ------------------------------------------------------------
    def create(self, template: str, *, label: str, wait_timeout_s: float = 90.0, **options: Any) -> Pack:
        """POST /packs?wait=true. On 504 or 202, poll until READY. On failure, delete the pack."""
        body = {"template": template, "label": label, **options}
        resp = self.session.post(f"{self.base}/packs", params={"wait": "true"}, json=body,
                                 timeout=max(self.timeout_s, 75))
        pack_id = None
        try:
            pack_id = resp.json().get("packId")
        except ValueError:
            pass
        if resp.status_code == 201:
            pack = parse_manifest(resp.json())
            if pack.status == "READY" or pack.people:
                return pack
        if resp.status_code not in (201, 202, 504) or not pack_id:
            if pack_id:
                self.delete(pack_id)
            raise PackError(f"cannot create a {template!r} pack: {describe(resp)}")
        try:
            return self.wait_ready(pack_id, timeout_s=wait_timeout_s)
        except Exception:
            self.delete(pack_id)
            raise

    def wait_ready(self, pack_id: str, *, timeout_s: float = 90.0, interval_s: float = 1.0) -> Pack:
        deadline = time.monotonic() + timeout_s
        while True:
            resp = self.get(pack_id)
            if resp.status_code == 200:
                status = resp.json().get("status")
                if status == "READY":
                    return parse_manifest(resp.json())
                if status in FINAL_PACK_STATES:
                    raise PackError(f"pack {pack_id} is {status}: {describe(resp)}")
            if time.monotonic() >= deadline:
                raise PackError(f"pack {pack_id} is not READY after {timeout_s:g} s: {describe(resp)}")
            time.sleep(interval_s)

    def wait_deleted(self, pack_id: str, *, timeout_s: float = 60.0, interval_s: float = 1.0) -> str:
        """Wait until GET /packs/{id} says DELETED (or 404). Return the last status."""
        deadline = time.monotonic() + timeout_s
        while True:
            resp = self.get(pack_id)
            status = "NOT_FOUND" if resp.status_code == 404 else resp.json().get("status")
            if status in ("DELETED", "NOT_FOUND"):
                return status
            if time.monotonic() >= deadline:
                raise PackError(f"pack {pack_id} is not deleted after {timeout_s:g} s: {describe(resp)}")
            time.sleep(interval_s)

    @contextmanager
    def pack(self, template: str, *, label: str, keep: bool = False, **options: Any) -> Iterator[Pack]:
        """Make a pack, yield it, and always delete it (also when the test fails)."""
        pack = self.create(template, label=label, **options)
        try:
            yield pack
        finally:
            if not keep:
                resp = self.delete(pack.pack_id)
                if resp.status_code not in (200, 202, 204, 404):
                    # The TTL of the pack is the safety net. Report, but do not hide the test result.
                    print(f"WARNING: teardown of {pack.pack_id} failed: {describe(resp)}")
