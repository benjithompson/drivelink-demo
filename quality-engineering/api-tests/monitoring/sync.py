#!/usr/bin/env python3
"""Create or update the BlazeMeter API Monitoring tests of the public gateway.

The source of truth is the JSON files in tests/ (next to this script). Each file holds one
test: name, description, steps (Runscope step format), the test environment and the schedules.
This script makes the bucket match the files. It uses the API Monitoring REST API
(https://api.runscope.com) and the Python standard library only.

Usage (from quality-engineering/api-tests/monitoring/):
    python3 sync.py                 # dry run: show the plan, change nothing
    python3 sync.py --apply         # create or update the tests in the bucket
    python3 sync.py --apply --only "Gateway health"
    python3 sync.py --apply --no-schedules

Environment:
    BZM_APITEST_BUCKET    bucket key (required)
    BZM_APITEST_TOKEN     access token; else the file api-testing-token.txt at the repo root
    GATEWAY_PUBLIC_URL    public URL of the gateway, for example the tunnel URL of `platform/bin/env expose`
    TEST_DATA_KEY         the X-Test-Data-Key of that environment (journey test only)

The script never prints the token, the test data key or a response body.
Exit 0 = done (or dry run), 1 = an API call failed, 2 = settings missing.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

API = "https://api.runscope.com"
HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
MANAGED_NOTE = "sync.py:"
ENV_REF = re.compile(r"\$\{env:([A-Z0-9_]+)\}")


class ApiError(RuntimeError):
    pass


class Client:
    def __init__(self, token: str, bucket: str):
        self._token = token
        self.bucket = bucket

    def call(self, method: str, path: str, body: dict | None = None) -> dict:
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(f"{API}{path}", data=data, method=method, headers={
            "Authorization": f"Bearer {self._token}", "Accept": "application/json",
            "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                raw = resp.read()
        except urllib.error.HTTPError as exc:
            message = ""
            try:
                message = json.loads(exc.read()).get("error", {}).get("message", "")
            except (ValueError, AttributeError):
                pass
            raise ApiError(f"{method} {path} -> {exc.code} {message}".strip()) from None
        return json.loads(raw)["data"] if raw.strip() else {}

    # ---- tests -------------------------------------------------------------------
    def find_test(self, name: str) -> dict | None:
        offset = 0
        while True:
            page = self.call("GET", f"/buckets/{self.bucket}/tests?count=50&offset={offset}")
            for test in page:
                if test.get("name") == name:
                    return test
            if len(page) < 50:
                return None
            offset += 50


def load_definitions(only: str | None) -> list[dict]:
    defs = [json.loads(p.read_text()) for p in sorted((HERE / "tests").glob("*.json"))]
    return [d for d in defs if only in (None, d["name"])]


def resolve_env(value, missing: set[str]):
    """Replace ${env:NAME} with the environment value. Keep {{runscope}} variables as they are."""
    if isinstance(value, dict):
        return {k: resolve_env(v, missing) for k, v in value.items()}
    if isinstance(value, list):
        return [resolve_env(v, missing) for v in value]
    if isinstance(value, str):
        def sub(m):
            got = os.environ.get(m.group(1))
            if not got:
                missing.add(m.group(1))
                return ""
            return got.rstrip("/") if m.group(1).endswith("_URL") else got
        return ENV_REF.sub(sub, value)
    return value


def read_token() -> str:
    token = os.environ.get("BZM_APITEST_TOKEN", "").strip()
    path = REPO / "api-testing-token.txt"
    if not token and path.is_file():
        token = path.read_text().strip()
    return token


def plan(defs: list[dict], with_schedules: bool) -> None:
    for d in defs:
        missing: set[str] = set()
        resolve_env(d["environment"], missing)
        kinds = [s["step_type"] for s in d["steps"]]
        print(f"- {d['name']}: {kinds.count('request')} requests, {kinds.count('pause')} pauses; "
              f"environment {d['environment']['name']!r} with variables "
              f"{sorted(d['environment']['initial_variables'])}")
        if with_schedules:
            print(f"  schedules: {', '.join(s['interval'] for s in d.get('schedules', [])) or 'none'}")
        if missing:
            print(f"  environment variables not set: {', '.join(sorted(missing))}")


def sync_one(client: Client, d: dict, with_schedules: bool) -> None:
    b = client.bucket
    test = client.find_test(d["name"])
    if test is None:
        test = client.call("POST", f"/buckets/{b}/tests", {"name": d["name"], "description": d["description"]})
        print(f"  created test {test['id']}")
    else:
        client.call("PUT", f"/buckets/{b}/tests/{test['id']}", {"name": d["name"], "description": d["description"]})
        print(f"  updated test {test['id']}")
    test_id = test["id"]

    # Steps: replace all. The JSON file is the source of truth.
    current = client.call("GET", f"/buckets/{b}/tests/{test_id}").get("steps", [])
    for step in current:
        client.call("DELETE", f"/buckets/{b}/tests/{test_id}/steps/{step['id']}")
    for step in d["steps"]:
        client.call("POST", f"/buckets/{b}/tests/{test_id}/steps", step)
    print(f"  steps: removed {len(current)}, added {len(d['steps'])}")

    # Environment: the test's own (local) environment with the same name, else the default one.
    missing: set[str] = set()
    wanted = resolve_env(d["environment"], missing)
    if missing:
        raise ApiError(f"environment variables not set: {', '.join(sorted(missing))}")
    envs = client.call("GET", f"/buckets/{b}/tests/{test_id}/environments")
    env = next((e for e in envs if e.get("name") == wanted["name"]), None)
    if env is None:
        default_id = client.call("GET", f"/buckets/{b}/tests/{test_id}").get("default_environment_id")
        env = next((e for e in envs if e.get("id") == default_id), None)
    if env is None:
        env = client.call("POST", f"/buckets/{b}/tests/{test_id}/environments", wanted)
    else:
        # The API refuses read-only fields (id, timestamps, ...). Send only the fields that it accepts.
        writable = ("name", "script", "preserve_cookies", "initial_variables", "regions", "verify_ssl",
                    "headers", "stop_on_failure", "retry_on_failure", "webhooks", "emails")
        merged = {k: env[k] for k in writable if env.get(k) is not None}
        merged.update(wanted)
        client.call("PUT", f"/buckets/{b}/tests/{test_id}/environments/{env['id']}", merged)
    print(f"  environment {wanted['name']!r}: variables {sorted(wanted['initial_variables'])} set")

    if not with_schedules:
        return
    schedules = client.call("GET", f"/buckets/{b}/tests/{test_id}/schedules")
    wanted_s = {(s["interval"], s["note"]) for s in d.get("schedules", [])}
    for s in schedules:
        key = (s.get("interval"), s.get("note", ""))
        if s.get("note", "").startswith(MANAGED_NOTE) and (key not in wanted_s or s.get("environment_id") != env["id"]):
            client.call("DELETE", f"/buckets/{b}/tests/{test_id}/schedules/{s['id']}")
            print(f"  removed schedule {s.get('interval')}")
    have = {(s.get("interval"), s.get("note", "")) for s in schedules if s.get("environment_id") == env["id"]}
    for interval, note in sorted(wanted_s - have):
        client.call("POST", f"/buckets/{b}/tests/{test_id}/schedules",
                    {"environment_id": env["id"], "interval": interval, "note": note})
        print(f"  added schedule {interval}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--apply", action="store_true", help="change the bucket (default: dry run)")
    parser.add_argument("--only", help="sync only the test with this name")
    parser.add_argument("--no-schedules", action="store_true", help="do not create or change schedules")
    args = parser.parse_args()

    defs = load_definitions(args.only)
    if not defs:
        print("No test definition matches.", file=sys.stderr)
        return 2
    with_schedules = not args.no_schedules
    print("Plan:")
    plan(defs, with_schedules)
    if not args.apply:
        print("Dry run. Add --apply to change the bucket.")
        return 0

    bucket = os.environ.get("BZM_APITEST_BUCKET", "").strip()
    token = read_token()
    if not bucket or not token:
        print("Set BZM_APITEST_BUCKET, and BZM_APITEST_TOKEN or api-testing-token.txt.", file=sys.stderr)
        return 2
    client = Client(token, bucket)
    try:
        for d in defs:
            print(f"{d['name']}:")
            sync_one(client, d, with_schedules)
    except ApiError as exc:
        print(f"API Monitoring call failed: {exc}", file=sys.stderr)
        return 1
    print("Done.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
