"""Data pack client for tests. Copy this file into your test project. Python 3.9+, standard library only.

    import datapack
    manifest = datapack.create("ev-owner", label="api-tests run 42")
    user = manifest["customers"][0]            # email, password, pin, userId, vehicles[...]
    ...
    datapack.delete(manifest["packId"])

    with datapack.pack("two-car-household") as manifest:   # deletes the pack at the end
        ...

Settings (environment variables):
    TDM_URL        API base, default http://localhost:8000/qe/test-data/v1 (the gateway of the environment)
    TEST_DATA_KEY  default dev-test-data-key

Command line:
    python datapack.py create fleet --customers 50 --label perf > manifest.json
    python datapack.py csv <packId> > users.csv
    python datapack.py delete <packId>

Owner: Quality Engineering. See quality-engineering/test-data/README.md.
"""

from __future__ import annotations

import argparse
import contextlib
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid
from typing import Any, Iterator, Optional

DEFAULT_URL = "http://localhost:8000/qe/test-data/v1"


class DataPackError(RuntimeError):
    def __init__(self, message: str, status: Optional[int] = None, body: Any = None) -> None:
        super().__init__(message)
        self.status = status
        self.body = body


def _base(base_url: Optional[str]) -> str:
    return (base_url or os.environ.get("TDM_URL") or DEFAULT_URL).rstrip("/")


def _request(method: str, url: str, key: Optional[str], body: Any = None, raw: bool = False,
             timeout: float = 90) -> Any:
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={
        "X-Test-Data-Key": key or os.environ.get("TEST_DATA_KEY", "dev-test-data-key"),
        "X-Correlation-Id": f"datapack-{uuid.uuid4()}",
        "Accept": "text/csv" if raw else "application/json",
        **({"Content-Type": "application/json"} if data else {}),
    })
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            text = resp.read().decode("utf-8")
            return text if raw else (json.loads(text) if text else None)
    except urllib.error.HTTPError as exc:
        text = exc.read().decode("utf-8", "replace")
        try:
            parsed: Any = json.loads(text)
        except ValueError:
            parsed = text
        detail = parsed.get("detail") if isinstance(parsed, dict) else text
        raise DataPackError(f"{method} {url} -> {exc.code}: {detail}", exc.code, parsed) from None


def get(pack_id: str, *, base_url: Optional[str] = None, key: Optional[str] = None) -> dict:
    return _request("GET", f"{_base(base_url)}/packs/{pack_id}", key)


def create(template: str = "ev-owner", *, customers: Optional[int] = None,
           vehicles_per_customer: Optional[int] = None, trips_per_vehicle: Optional[int] = None,
           ttl_minutes: Optional[int] = None, label: Optional[str] = None, base_url: Optional[str] = None,
           key: Optional[str] = None, timeout_s: float = 300, poll_s: float = 1.0) -> dict:
    """Ask for a new pack and wait until it is READY. Returns the manifest. Raises DataPackError."""
    body: dict[str, Any] = {"template": template}
    for name, value in (("customers", customers), ("vehiclesPerCustomer", vehicles_per_customer),
                        ("tripsPerVehicle", trips_per_vehicle), ("ttlMinutes", ttl_minutes), ("label", label)):
        if value is not None:
            body[name] = value
    accepted = _request("POST", f"{_base(base_url)}/packs", key, body)
    pack_id = accepted["packId"]
    deadline = time.monotonic() + timeout_s
    while True:
        manifest = get(pack_id, base_url=base_url, key=key)
        if manifest["status"] == "READY":
            return manifest
        if manifest["status"] != "PROVISIONING":
            raise DataPackError(f"pack {pack_id} is {manifest['status']}: {manifest.get('error')}", body=manifest)
        if time.monotonic() > deadline:
            raise DataPackError(f"pack {pack_id} is not READY after {timeout_s:.0f} s", body=manifest)
        time.sleep(poll_s)


def delete(pack_id: str, *, base_url: Optional[str] = None, key: Optional[str] = None) -> dict:
    """Teardown in all services and upstreams. Returns {packId, status, teardown}."""
    return _request("DELETE", f"{_base(base_url)}/packs/{pack_id}", key)


def export_csv(pack_id: str, *, base_url: Optional[str] = None, key: Optional[str] = None) -> str:
    """One row per vehicle: email,password,pin,userId,vin,powertrain,nickname,crmContactId,packId."""
    return _request("GET", f"{_base(base_url)}/packs/{pack_id}/export.csv", key, raw=True)


@contextlib.contextmanager
def pack(template: str = "ev-owner", **kwargs: Any) -> Iterator[dict]:
    """Create a pack, yield its manifest, delete it at the end (also when the test fails)."""
    manifest = create(template, **kwargs)
    try:
        yield manifest
    finally:
        try:
            delete(manifest["packId"], base_url=kwargs.get("base_url"), key=kwargs.get("key"))
        except DataPackError as exc:
            print(f"datapack: teardown of {manifest['packId']} failed: {exc}", file=sys.stderr)


def _main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="DriveLink data pack client")
    sub = parser.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("create")
    c.add_argument("template")
    c.add_argument("--customers", type=int)
    c.add_argument("--vehicles-per-customer", type=int)
    c.add_argument("--trips-per-vehicle", type=int)
    c.add_argument("--ttl-minutes", type=int)
    c.add_argument("--label")
    for name in ("get", "delete", "csv"):
        sub.add_parser(name).add_argument("pack_id")
    args = parser.parse_args(argv)
    if args.cmd == "create":
        out: Any = create(args.template, customers=args.customers, vehicles_per_customer=args.vehicles_per_customer,
                          trips_per_vehicle=args.trips_per_vehicle, ttl_minutes=args.ttl_minutes, label=args.label)
    elif args.cmd == "get":
        out = get(args.pack_id)
    elif args.cmd == "delete":
        out = delete(args.pack_id)
    else:
        sys.stdout.write(export_csv(args.pack_id))
        return 0
    json.dump(out, sys.stdout, indent=2)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(_main(sys.argv[1:]))
    except DataPackError as exc:
        print(f"datapack: {exc}", file=sys.stderr)
        sys.exit(1)
