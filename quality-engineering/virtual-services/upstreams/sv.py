#!/usr/bin/env python3
"""Operate the BlazeMeter virtual services that stand in for the TSP, CRM and DMS upstreams.

Commands (all three virtual services, or one with --only tsp|crm|dms):
  status    show the service id, virtual service id, status, transactions and data mode
  deploy    deploy a stopped virtual service, wait for RUNNING, then write its URL (as `env`)
  stop      stop the virtual service (it keeps its state)
  reset     configure with keepBlazeData=false: the state goes back to the baseline records; wait for RUNNING
  export    write <name>-service.json: the transactions and the service data model,
            without timestamps and user names
  env       write TSP_VS_URL, CRM_VS_URL, DMS_VS_URL into secrets.properties (repository root);
            other lines stay; the URLs are not printed
  test      run the conformance suite against the URLs in secrets.properties, with EXPECT_BASELINE=1
            (extra arguments go to pytest; pytest must be installed)

Credentials: env BLAZEMETER_API_KEY = path to a JSON file with "id" and "secret" (Basic auth).
The default is api-key.json in the repository root. The script never prints the key or the endpoints.
Standard library only.
"""
import argparse
import base64
import io
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent


def _repo_root(start: Path) -> Path:
    for d in [start, *start.parents]:
        if (d / ".git").exists():
            return d
    raise SystemExit("Repository root (.git) not found.")


ROOT = _repo_root(HERE)
SECRETS = ROOT / "secrets.properties"
API = "https://mock.blazemeter.com/api/v1"
WORKSPACE = 2194183
UPSTREAMS = {
    "tsp": {"name": "drivelink-tsp", "service_id": 448859, "vs_id": 373329, "secret": "TSP_VS_URL"},
    "crm": {"name": "drivelink-crm", "service_id": 448860, "vs_id": 373332, "secret": "CRM_VS_URL"},
    "dms": {"name": "drivelink-dms", "service_id": 448861, "vs_id": 373333, "secret": "DMS_VS_URL"},
}
VOLATILE = {"created", "updated", "createdBy", "updatedBy", "createdDate", "updatedDate", "link",
            "createdAt", "updatedAt"}


class ApiError(Exception):
    pass


_AUTH = None


def auth_header():
    global _AUTH
    if _AUTH is None:
        path = Path(os.environ.get("BLAZEMETER_API_KEY") or ROOT / "api-key.json")
        if not path.is_file():
            sys.exit("Set BLAZEMETER_API_KEY to the path of a JSON file with 'id' and 'secret'.")
        key = json.loads(path.read_text())
        _AUTH = "Basic " + base64.b64encode(f"{key['id']}:{key['secret']}".encode()).decode()
    return _AUTH


def call(method, path, body=None, raw=False, retries=5):
    """One REST call. Retries on 429, 5xx and network errors. The error text has no credentials."""
    url = path if path.startswith("http") else f"{API}/workspaces/{WORKSPACE}{path}"
    shown = path if not path.startswith("http") else path.replace(API, "")
    data = json.dumps(body).encode() if body is not None else None
    for attempt in range(retries):
        req = urllib.request.Request(url, data=data, method=method, headers={
            "Authorization": auth_header(), "Content-Type": "application/json", "Accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                payload = resp.read()
            return payload if raw else (json.loads(payload) if payload else None)
        except urllib.error.HTTPError as e:
            text = e.read().decode(errors="replace")
            if (e.code == 429 or e.code >= 500) and attempt < retries - 1:
                time.sleep(2 ** attempt)
                continue
            raise ApiError(f"{method} {shown} -> {e.code}: {text[:500]}") from None
        except urllib.error.URLError as e:
            if attempt < retries - 1:
                time.sleep(2 ** attempt)
                continue
            raise ApiError(f"{method} {shown} -> {e.reason}") from None


def read_vs(u):
    return call("GET", f"/service-mocks/{u['vs_id']}")["result"]


def wait_tracking(tracking, timeout_s=600):
    uuid = tracking["trackingId"]
    end = time.monotonic() + timeout_s
    while time.monotonic() < end:
        t = call("GET", f"{API}/trackings/{uuid}")["result"]
        if t["status"] in ("FINISHED", "FAILED"):
            if t["status"] == "FAILED" or t.get("errors"):
                raise ApiError(f"tracking {uuid}: {t['status']} {t.get('errors')}")
            return t
        time.sleep(5)
    raise ApiError(f"tracking {uuid} did not finish in {timeout_s} s")


def wait_status(u, wanted, timeout_s=600):
    end = time.monotonic() + timeout_s
    while time.monotonic() < end:
        vs = read_vs(u)
        if vs["status"] == wanted:
            return vs
        if vs["status"] == "FAILED":
            raise ApiError(f"virtual service {u['vs_id']} FAILED")
        time.sleep(5)
    raise ApiError(f"virtual service {u['vs_id']} is not {wanted} after {timeout_s} s")


def endpoint(vs):
    return next((e["endpoint"] for e in vs.get("endpoints") or [] if e.get("runnerSubType") == "HTTPS"), None)


def wait_ready(vs, timeout_s=180):
    """After RUNNING, the endpoint can answer 503 for some seconds. Wait until it answers anything else.
    Returns the seconds waited. The request path matches no transaction (answer 404)."""
    url = endpoint(vs)
    start = time.monotonic()
    while url and time.monotonic() - start < timeout_s:
        try:
            with urllib.request.urlopen(url.rstrip("/") + "/sv-ready-check", timeout=30):
                return time.monotonic() - start
        except urllib.error.HTTPError as e:
            if e.code != 503:
                return time.monotonic() - start
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            pass
        time.sleep(5)
    raise ApiError(f"virtual service {vs['id']} does not answer after {timeout_s} s")


# ---------------------------------------------------------------- commands

def cmd_status(key, u):
    vs = read_vs(u)
    print(f"{key}: service {u['name']} ({u['service_id']}), virtual service {vs['name']} ({vs['id']}), "
          f"status {vs['status']}, {len(vs.get('mockServiceTransactions') or [])} transactions, "
          f"data mode {vs.get('cacheType')}, location {vs.get('locationName')}")


def cmd_deploy(key, u):
    vs = read_vs(u)
    if vs["status"] != "RUNNING":
        start = time.monotonic()
        wait_tracking(call("GET", f"/service-mocks/{u['vs_id']}/deploy")["result"])
        ready = wait_ready(wait_status(u, "RUNNING"))
        print(f"{key}: deployed, RUNNING and answering ({time.monotonic() - start:.0f} s, "
              f"of which {ready:.0f} s waiting for the endpoint).")
    else:
        print(f"{key}: already RUNNING.")
    cmd_env(key, u)


def cmd_stop(key, u):
    vs = read_vs(u)
    if vs["status"] in ("STOPPED", "NOT_DEPLOYED"):
        print(f"{key}: already {vs['status']}.")
        return
    wait_tracking(call("GET", f"/service-mocks/{u['vs_id']}/stop")["result"])
    print(f"{key}: stopped. The state stays until the next reset.")


def cmd_reset(key, u):
    vs = read_vs(u)
    if vs["status"] != "RUNNING":
        sys.exit(f"{key}: the virtual service is {vs['status']}. Run 'deploy' first.")
    start = time.monotonic()
    wait_tracking(call("GET", f"/service-mocks/{u['vs_id']}/configure?keepBlazeData=false")["result"])
    ready = wait_ready(wait_status(u, "RUNNING"))
    print(f"{key}: reset to the baseline records, RUNNING and answering ({time.monotonic() - start:.0f} s, "
          f"of which {ready:.0f} s waiting for the endpoint).")


def strip_volatile(node):
    if isinstance(node, dict):
        return {k: strip_volatile(v) for k, v in sorted(node.items()) if k not in VOLATILE}
    if isinstance(node, list):
        return [strip_volatile(v) for v in node]
    return node


def service_data(archive):
    """The data model and global variables from the packages zip inside the service export."""
    out = {}
    for name in archive.namelist():
        if not name.startswith("packages-"):
            continue
        packages = zipfile.ZipFile(io.BytesIO(archive.read(name)))
        for asset in sorted(packages.namelist()):
            if "/assets/" in asset and asset.endswith(".json") and ("data-model-MS" in asset or "global-entity-global" in asset):
                doc = json.loads(packages.read(asset))
                kind = "dataModel" if "data-model" in asset else "globalVariables"
                content = (doc.get("data") or {}).get("content", doc)
                out[kind] = strip_volatile(json.loads(content) if isinstance(content, str) else content)
    return out


def cmd_export(key, u):
    archive = zipfile.ZipFile(io.BytesIO(call("GET", f"/services/{u['service_id']}/export", raw=True)))
    txn_file = next(n for n in archive.namelist() if n.startswith("txns_"))
    data = strip_volatile(json.loads(archive.read(txn_file)))
    data["transactions"].sort(key=lambda t: t["name"])
    data["serviceData"] = service_data(archive)
    text = json.dumps(data, indent=2, ensure_ascii=False, sort_keys=True) + "\n"
    if "@perforce.com" in text or '"Authorization"' in text:
        print(f"{key}: warning: the export has a user name or an Authorization value. Check before commit.")
    path = HERE / f"{u['name']}-service.json"
    path.write_text(text)
    print(f"{key}: wrote {path.relative_to(ROOT)} ({len(data['transactions'])} transactions).")


def write_secret(name, value):
    lines = SECRETS.read_text().splitlines() if SECRETS.exists() else []
    lines = [ln for ln in lines if not ln.startswith(f"{name}=")] + [f"{name}={value}"]
    SECRETS.write_text("\n".join(lines) + "\n")


def cmd_env(key, u):
    vs = read_vs(u)
    url = endpoint(vs)
    if vs["status"] != "RUNNING" or not url:
        print(f"{key}: the virtual service is {vs['status']}; {u['secret']} not written.")
        return
    write_secret(u["secret"], url.rstrip("/"))
    print(f"{key}: wrote {u['secret']} to {SECRETS.name} (the URL is not printed).")


def read_secrets():
    values = {}
    if SECRETS.exists():
        for line in SECRETS.read_text().splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                values[k.strip()] = v.strip()
    return values


def cmd_test(keys, pytest_args):
    try:
        import pytest  # noqa: F401
    except ImportError:
        sys.exit("pytest is missing. Run: uv run --with pytest python sv.py test   (or: pip install pytest)")
    secrets = read_secrets()
    env = dict(os.environ, EXPECT_BASELINE="1")  # the virtual services have the baseline records
    for key in keys:
        name = UPSTREAMS[key]["secret"]
        if name not in secrets:
            sys.exit(f"{name} is not in {SECRETS.name}. Run 'sv.py env' first.")
        env[f"{key.upper()}_BASE_URL"] = secrets[name]
    suites = [str(HERE / "conformance" / f"test_{k}.py") for k in keys]
    return subprocess.call([sys.executable, "-m", "pytest", *suites, *pytest_args], env=env)


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0],
                                     formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__)
    parser.add_argument("command", choices=["status", "deploy", "stop", "reset", "export", "env", "test"])
    parser.add_argument("--only", choices=sorted(UPSTREAMS), help="one upstream instead of all three")
    args, rest = parser.parse_known_args()
    keys = [args.only] if args.only else list(UPSTREAMS)
    if args.command == "test":
        sys.exit(cmd_test(keys, rest))
    if rest:
        parser.error(f"unknown arguments: {rest}")
    handler = globals()[f"cmd_{args.command}"]
    try:
        for key in keys:
            handler(key, UPSTREAMS[key])
    except ApiError as e:
        sys.exit(f"BlazeMeter API error: {e}")


if __name__ == "__main__":
    main()
