#!/usr/bin/env python3
"""BlazeMeter Test Data for the DriveLink gateway load test. Python 3.9+, standard library only.

The tool sets up a BlazeMeter performance test that gets its users from data packs:

  * a test data model with one entity, `packCustomers` (one row per virtual user), and
  * a test data orchestration (an API publish target) that, before the run, calls
    POST /qe/test-data/v1/packs?wait=true once per row (one fleet pack with 1 customer per row)
    and puts the manifest values into the row; after the run, it calls DELETE .../packs/{packId}.

BlazeMeter writes the rows to `packCustomers.csv` next to the script. customer-journey.jmx reads
that file (JMeter property data_file=packCustomers.csv).

Commands (run from any folder):

  create-test  --name NAME [--copy-from 16078709] [--users 2] [--hold 1m] [--ramp 10s] [--location us-east4-a]
               Make a new test in the project. Upload the Taurus file, the JMX and pack-settings.csv.
  upload       --test ID [--users 2] [--hold 1m] [--ramp 10s] [--location us-east4-a]
               Upload the three files again (for example after a new tunnel host) and set the load.
  apply        --test ID [--users N]
               Make or update the orchestration (asset in the Asset Repository) and put the model
               into the test (dependencies.data). Stores the test data key as a private variable.
  show         --test ID            Print the model and the orchestration. Private values are masked.
  preview      --test ID            Validate the model and generate the CSV with no orchestration.
  dry-run      --test ID [--rows N] [--keep]
               Run the orchestration stand-alone (no load): make N packs, print the rows, delete
               the packs (unless --keep).
  run          --test ID [--no-wait]  Start the test and wait for the end. Print the summary.
  check        --master ID           Print the run summary, the orchestration logs (rows, response
               codes, pack ids) and the status of each pack now.
  remove       --test ID [--delete-test]
               Remove the model from the test and delete the orchestration asset and its package.

Settings (flags or environment variables):
  --workspace / BZM_WORKSPACE   default 2194183 ("Ben T", account "BlazeMeter SE Demo" 291446)
  --project   / BZM_PROJECT     default 2613758 ("DriveLink")
  --env       / DRIVELINK_ENV   default drivelink-vs (the environment name for platform/bin/env)
  BZM_API_KEY_FILE              default <repo>/api-key.json ({"id": ..., "secret": ...})
  GATEWAY_URL                   default: platform/environments/.state/<env>.public-url
  TEST_DATA_KEY                 default: the output of `platform/bin/env key --name <env>`

The tool never prints the BlazeMeter key, the test data key or pack passwords.
Owner: Quality Engineering. See README.md in this folder.
"""

from __future__ import annotations

import argparse
import base64
import copy
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from typing import Any, Optional

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
GATEWAY_DIR = REPO / "quality-engineering" / "performance" / "gateway"

BZM = "https://a.blazemeter.com/api/v4"
AR = "https://ar.blazemeter.com/api/v1"
TDM = "https://tdm.blazemeter.com/api/v1"

ENTITY = "packCustomers"
CSV_FILE = f"{ENTITY}.csv"
TARGET = "drivelinkDataPacks"
SETTINGS_CSV = "pack-settings.csv"
# A second, one-row entity. The Taurus file lists its CSV in `data-sources`, so that the execution
# "has data sources". The JMX does not use it.
RUN_ENTITY = "runInfo"
RUN_CSV = f"{RUN_ENTITY}.csv"
ASSET_PREFIX = "drivelink-packs-test-"
# The order of the requirements is the column order of the CSV (measured). The JMX reads the
# first nine columns by position: email,password,pin,userId,vin,powertrain,nickname,crmContactId,packId.
JMX_COLUMNS = ["email", "password", "pin", "userId", "vin", "powertrain", "nickname", "crmContactId", "packId"]
EXTRACT = {
    "email": "/customers/0/email",
    "password": "/customers/0/password",
    "pin": "/customers/0/pin",
    "userId": "/customers/0/userId",
    "vin": "/customers/0/vehicles/0/vin",
    "powertrain": "/customers/0/vehicles/0/powertrain",
    "nickname": "/customers/0/vehicles/0/nickname",
    "crmContactId": "/customers/0/crmContactId",
    "packId": "/packId",
}
SECRET_COLUMNS = {"password"}


# ---------------------------------------------------------------- settings and HTTP

class ApiError(RuntimeError):
    def __init__(self, message: str, status: int = 0, body: Any = None) -> None:
        super().__init__(message)
        self.status = status
        self.body = body


def _auth() -> str:
    path = Path(os.environ.get("BZM_API_KEY_FILE") or REPO / "api-key.json")
    try:
        k = json.loads(path.read_text())
        return "Basic " + base64.b64encode(f"{k['id']}:{k['secret']}".encode()).decode()
    except (OSError, KeyError, ValueError) as e:
        sys.exit(f"Cannot read the BlazeMeter API key from {path}: {type(e).__name__}")


def call(method: str, url: str, body: Any = None, accept: str = "application/json",
         raw_body: Optional[bytes] = None, content_type: Optional[str] = None, timeout: float = 180) -> Any:
    data = raw_body if raw_body is not None else (json.dumps(body).encode() if body is not None else None)
    headers = {"Authorization": _auth(), "Accept": accept}
    if data is not None:
        headers["Content-Type"] = content_type or "application/json"
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                text = r.read().decode("utf-8", "replace")
                if accept != "application/json":
                    return text
                return json.loads(text) if text.strip() else None
        except urllib.error.HTTPError as e:
            text = e.read().decode("utf-8", "replace")
            if e.code in (429, 502, 503, 504) and attempt < 3:
                time.sleep(2 * (attempt + 1))
                continue
            try:
                parsed = json.loads(text)
            except ValueError:
                parsed = text[:500]
            raise ApiError(f"{method} {url.split('?')[0]} -> HTTP {e.code}: {str(parsed)[:400]}", e.code, parsed)
        except urllib.error.URLError as e:
            if attempt < 3:
                time.sleep(2 * (attempt + 1))
                continue
            raise ApiError(f"{method} {url.split('?')[0]} -> {e.reason}")
    raise ApiError(f"{method} {url} failed")


def gateway_url(env: str) -> str:
    v = os.environ.get("GATEWAY_URL")
    if not v:
        f = REPO / "platform" / "environments" / ".state" / f"{env}.public-url"
        if not f.exists():
            sys.exit(f"No public gateway URL. Run `platform/bin/env expose --name {env}` or set GATEWAY_URL.")
        v = f.read_text().strip()
    return v.rstrip("/")


def test_data_key(env: str) -> str:
    v = os.environ.get("TEST_DATA_KEY")
    if v:
        return v
    r = subprocess.run([str(REPO / "platform" / "bin" / "env"), "key", "--name", env],
                       capture_output=True, text=True)
    if r.returncode != 0 or not r.stdout.strip():
        sys.exit(f"`platform/bin/env key --name {env}` failed. Set TEST_DATA_KEY.")
    return r.stdout.strip()


def multipart(files: dict[str, bytes]) -> tuple[bytes, str]:
    boundary = "----bzmtd" + uuid.uuid4().hex
    out = b""
    for name, content in files.items():
        out += (f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\n"
                f"Content-Type: application/octet-stream\r\n\r\n").encode() + content + b"\r\n"
    out += f"--{boundary}--\r\n".encode()
    return out, f"multipart/form-data; boundary={boundary}"


# ---------------------------------------------------------------- the model and the orchestration

def build_model(users: int, publish_ref: str, base_url: str, key: str) -> dict:
    """The test data model of the test (dependencies.data). One row per virtual user."""
    requirements: dict[str, str] = {}
    for c in JMX_COLUMNS:            # filled by the orchestration; an empty string until then
        requirements[c] = '""'
    # Synthetic values (generator functions):
    requirements["rowNo"] = "sequenceGenerator(1)"
    requirements["packLabel"] = '"bzm-tdo " + ${rowNo} + " " + uuidGenerator()'
    # Values from a data source (the CSV file pack-settings.csv, uploaded to the test):
    for c in ("template", "vehiclesPerCustomer", "ttlMinutes"):
        requirements[c] = f'valueOfCSV("{SETTINGS_CSV}", "{c}")'
    properties = {n: {"type": "string"} for n in requirements}
    properties["rowNo"] = {"type": "integer"}
    return {
        "schema": "http://blazemeter.com/blazedata/schema",
        "id": "datamodels/testParameters",
        "title": "Test Parameters",
        "description": "DriveLink: one data pack customer per virtual user",
        "kind": "tdm",
        "type": "object",
        "entities": {
            ENTITY: {
                "title": ENTITY,
                "type": "object",
                "repeat": users,
                "properties": properties,
                "requirements": requirements,
                "datasources": [{
                    "id": {"fileName": SETTINGS_CSV}, "type": "csv", "name": SETTINGS_CSV,
                    "loop": True, "headless": False, "delimiter": ",", "quoted": False,
                }],
                "targets": {
                    "defaultCsv": {"type": "csv", "file": CSV_FILE, "isHeadless": False},
                    TARGET: {
                        "type": "apiPublish",
                        "requestConfig": {"baseUrl": base_url, "privateVariables": {"testDataKey": key}},
                        "privateLocation": [],
                        "publishConfigurationName": publish_ref,
                    },
                },
            },
            RUN_ENTITY: {
                "title": RUN_ENTITY,
                "type": "object",
                "repeat": 1,
                "properties": {"runId": {"type": "string"}},
                "requirements": {"runId": "uuidGenerator()"},
                "targets": {"defaultCsv": {"type": "csv", "file": RUN_CSV, "isHeadless": False}},
                "datasources": [],
            },
        },
    }


def _continue_on_error() -> dict:
    act = [{"continueIteration": {}}]
    return {
        "catch": {"actions": act},
        "assertions": [
            {"condition": {"selector": {"statusCode": {}}, "test": {"within": {"s": 400, "e": 499}}}, "actions": act},
            {"condition": {"selector": {"statusCode": {}}, "test": {"within": {"s": 500, "e": 599}}}, "actions": act},
        ],
    }


def build_publish_config() -> dict:
    """API publish config: create = before the run, delete = after the run. One request per row."""
    body = ('{"template":"${_data.template}","customers":1,'
            '"vehiclesPerCustomer":${_data.vehiclesPerCustomer},'
            '"ttlMinutes":${_data.ttlMinutes},"label":"${_data.packLabel}"}')
    create = {
        "method": "POST",
        "runOption": "each",
        "url": "${_env.baseUrl}/qe/test-data/v1/packs?wait=true",
        "headers": {"Content-Type": "application/json", "X-Test-Data-Key": "${_env.testDataKey}"},
        "request": body,
        # No catch: when the pack call fails, the extraction fails, and BlazeMeter stops the
        # publish and marks the test as failed (measured with the stand-alone publish).
        "result": {k: {"source": "body", "value": v, "type": "jsonpointer"} for k, v in EXTRACT.items()},
    }
    delete = {
        "method": "DELETE",
        "runOption": "each",
        "url": "${_env.baseUrl}/qe/test-data/v1/packs/${_data.packId}",
        "headers": {"X-Test-Data-Key": "${_env.testDataKey}"},
        "request": "",
        **_continue_on_error(),      # one failed teardown must not stop the others
    }
    return {ENTITY: {"create": [create], "delete": [delete]}}


def settings_csv() -> bytes:
    return b"template,vehiclesPerCustomer,ttlMinutes\nfleet,1,60\n"


def taurus_yaml(host: str, users: int, hold_s: int, ramp_s: int) -> str:
    tpl = (GATEWAY_DIR / "blazemeter-gateway.template.yaml").read_text()
    body = tpl[tpl.index("execution:"):]
    body = (body.replace("GATEWAY_HOST", host)
                .replace("data_file: pack.csv", f"data_file: {CSV_FILE}")
                .replace("concurrency: 10", f"concurrency: {users}")
                .replace("ramp-up: 1m", f"ramp-up: {ramp_s}s")
                .replace("hold-for: 2m", f"hold-for: {hold_s}s")
                .replace("users: 10", f"users: {users}")
                .replace("rampup: 60", f"rampup: {ramp_s}")
                .replace("duration: 180", f"duration: {ramp_s + hold_s}"))
    body = body.rstrip("\n") + f"\n    data-sources:\n    - path: {RUN_CSV}\n      loop: true\n"
    head = ("# Main script of a BlazeMeter test with BlazeMeter Test Data (made by bzm_test_data.py).\n"
            f"# The users come from {CSV_FILE}: BlazeMeter writes it before the run from the test data\n"
            "# model, after the orchestration made one data pack per row.\n")
    return head + body


def _seconds(v: str) -> int:
    v = v.strip()
    return int(v[:-1]) * 60 if v.endswith("m") else int(v.rstrip("s"))


# ---------------------------------------------------------------- BlazeMeter objects

def get_test(test_id: int) -> dict:
    return call("GET", f"{BZM}/tests/{test_id}")["result"]


def put_dependencies(test_id: int, deps: Any) -> dict:
    return call("PATCH", f"{BZM}/tests/{test_id}", {"dependencies": deps})["result"]


def find_package(ws: int, name: str) -> Optional[dict]:
    q = urllib.parse.quote(f"name={name}")
    res = call("GET", f"{AR}/workspaces/{ws}/packages?q={q}&limit=200").get("result") or []
    return next((p for p in res if p.get("name") == name), None)


def find_asset(ws: int, package_id: str, name: str) -> Optional[dict]:
    q = urllib.parse.quote(f"packageId={package_id}")
    res = call("GET", f"{AR}/workspaces/{ws}/assets?q={q}&limit=200").get("result") or []
    return next((a for a in res if a.get("name") == name and a.get("type") == "publish-configuration"), None)


def upsert_publish_config(ws: int, test_id: int) -> str:
    """Make or update the publish-configuration asset. Returns '<packageId>/<assetName>'."""
    name = f"{ASSET_PREFIX}{test_id}"
    pkg = find_package(ws, name) or call("POST", f"{AR}/workspaces/{ws}/packages", {
        "name": name, "displayName": name, "version": "1.0.0", "dependencies": {}})["result"]
    content = json.dumps(build_publish_config())
    asset = find_asset(ws, pkg["id"], name)
    body = {"packageId": pkg["id"], "name": name, "displayName": name, "type": "publish-configuration",
            "metadata": {}, "data": {"content": content}, "dependencies": {}}
    if asset:
        body.pop("dependencies")  # PUT with "dependencies": {} -> 500 "newDependencies.forEach is not a function"
        call("PUT", f"{AR}/workspaces/{ws}/assets/{asset['id']}", body)
    else:
        call("POST", f"{AR}/workspaces/{ws}/assets", body)
    return f"{pkg['id']}/{name}"


def read_publish_config(ws: int, ref: str) -> Optional[dict]:
    package_id, name = ref.split("/", 1)
    asset = find_asset(ws, package_id, name)
    if not asset:
        return None
    full = call("GET", f"{AR}/workspaces/{ws}/assets/{asset['id']}?withData=true")["result"]
    return {"assetId": asset["id"], "packageId": package_id,
            "config": json.loads((full.get("data") or {}).get("content") or "{}")}


def masked(model: Any) -> Any:
    m = copy.deepcopy(model)
    for ent in ((m or {}).get("entities") or {}).values():
        for tgt in (ent.get("targets") or {}).values():
            pv = (tgt.get("requestConfig") or {}).get("privateVariables")
            if isinstance(pv, dict):
                tgt["requestConfig"]["privateVariables"] = {k: "***" for k in pv}
    return m


# ---------------------------------------------------------------- commands

def _test_config(src: dict) -> dict:
    c = src["configuration"]
    config = {k: c[k] for k in ("type", "designatedJmeterVersions", "executionType", "enableFailureCriteria",
                                "scriptType", "testMode", "plugins") if k in c}
    config["filename"] = "blazemeter-gateway.yaml"
    return config


def _upload(tid: int, env: str, users: int, hold_s: int, ramp_s: int, location: str, config: dict) -> list[str]:
    host = urllib.parse.urlparse(gateway_url(env)).hostname
    files = {
        "blazemeter-gateway.yaml": taurus_yaml(host, users, hold_s, ramp_s).encode(),
        "customer-journey.jmx": (GATEWAY_DIR / "customer-journey.jmx").read_bytes(),
        SETTINGS_CSV: settings_csv(),
    }
    for name, content in files.items():
        raw, ctype = multipart({name: content})
        call("POST", f"{BZM}/tests/{tid}/files", raw_body=raw, content_type=ctype)
    execs = [{"executor": "jmeter", "concurrency": users, "holdFor": f"{hold_s}s", "rampUp": f"{ramp_s}s",
              "locations": {location: users}, "locationsPercents": {location: 100}, "scenario": "journey"}]
    call("PATCH", f"{BZM}/tests/{tid}", {"configuration": config, "overrideExecutions": execs})
    return list(files)


def cmd_create_test(a: argparse.Namespace) -> None:
    config = _test_config(get_test(a.copy_from))
    tid = call("POST", f"{BZM}/tests", {"name": a.name, "projectId": a.project, "configuration": config})["result"]["id"]
    hold_s, ramp_s = _seconds(a.hold), _seconds(a.ramp)
    files = _upload(tid, a.env, a.users, hold_s, ramp_s, a.location, config)
    print(json.dumps({"testId": tid, "name": a.name, "projectId": a.project, "files": files,
                      "users": a.users, "hold": f"{hold_s}s", "rampUp": f"{ramp_s}s", "location": a.location}, indent=1))


def cmd_upload(a: argparse.Namespace) -> None:
    config = _test_config(get_test(a.test))
    hold_s, ramp_s = _seconds(a.hold), _seconds(a.ramp)
    files = _upload(a.test, a.env, a.users, hold_s, ramp_s, a.location, config)
    print(json.dumps({"testId": a.test, "files": files, "users": a.users, "hold": f"{hold_s}s",
                      "rampUp": f"{ramp_s}s", "location": a.location}, indent=1))


def cmd_apply(a: argparse.Namespace) -> None:
    test = get_test(a.test)
    users = a.users or int(((test.get("overrideExecutions") or [{}])[0]).get("concurrency") or 2)
    ref = upsert_publish_config(a.workspace, a.test)
    model = build_model(users, ref, gateway_url(a.env), test_data_key(a.env))
    deps = test.get("dependencies") or {}
    if isinstance(deps, list):
        deps = {}
    deps["data"] = model
    put_dependencies(a.test, deps)
    print(json.dumps({"testId": a.test, "entity": ENTITY, "rows": users, "csv": CSV_FILE,
                      "target": TARGET, "publishConfigurationName": ref,
                      "privateVariables": ["testDataKey"]}, indent=1))


def cmd_show(a: argparse.Namespace) -> None:
    test = get_test(a.test)
    model = (test.get("dependencies") or {}).get("data") if isinstance(test.get("dependencies"), dict) else None
    out: dict[str, Any] = {"testId": a.test, "name": test["name"], "model": masked(model)}
    for ent in ((model or {}).get("entities") or {}).values():
        for tname, tgt in (ent.get("targets") or {}).items():
            if tgt.get("type") == "apiPublish":
                out.setdefault("orchestration", {})[tname] = read_publish_config(a.workspace, tgt["publishConfigurationName"])
    print(json.dumps(out, indent=1))


def _model_of(test_id: int) -> dict:
    deps = get_test(test_id).get("dependencies")
    model = deps.get("data") if isinstance(deps, dict) else None
    if not model:
        sys.exit(f"Test {test_id} has no test data model. Run `apply` first.")
    return model


def _csv_context(test_id: int) -> dict:
    """Signed links of the test files, for the valueOfCSV data source."""
    files = call("GET", f"{BZM}/tests/{test_id}/files").get("result") or []
    csvs = [{"name": f["name"], "location": f["link"]} for f in files
            if f.get("name") == SETTINGS_CSV and f.get("link")]
    return {"csvs": csvs}


def cmd_preview(a: argparse.Namespace) -> None:
    model = masked(_model_of(a.test))
    for ent in model["entities"].values():   # only the CSV target is needed to generate rows
        ent["targets"] = {k: v for k, v in ent["targets"].items() if v.get("type") == "csv"}
    body = {"data": {"type": "datamodel", "attributes": {"model": model, "context": _csv_context(a.test)}}}
    v = call("POST", f"{TDM}/workspaces/{a.workspace}/datamodels/validate", body)
    print("validate:", json.dumps(v.get("result")))
    print(call("POST", f"{TDM}/workspaces/{a.workspace}/testdata/generatefile", body, accept="text/csv"))


def _publish(ws: int, rows: list[dict], steps: list[dict], model_ent: dict, tgt: dict) -> dict:
    body = {"data": {"type": "api-publish", "attributes": {
        "data": rows,
        "publishConfig": {ENTITY: {"create": steps}},
        "publishKey": ENTITY,
        "requestConfig": tgt["requestConfig"],
        "properties": list(model_ent["requirements"]),
        "privateLocation": {},
    }}}
    return call("POST", f"{TDM}/api-publish/publish", body, timeout=600)["result"]


def _row_view(model_row: dict) -> dict:
    return {k: ("***" if k in SECRET_COLUMNS and model_row.get(k) else model_row.get(k))
            for k in JMX_COLUMNS + ["packLabel"]}


def cmd_dry_run(a: argparse.Namespace) -> None:
    model = _model_of(a.test)
    ent = model["entities"][ENTITY]
    tgt = ent["targets"][TARGET]
    pc = read_publish_config(a.workspace, tgt["publishConfigurationName"])
    if not pc:
        sys.exit("The orchestration asset is missing. Run `apply` again.")
    # 1. The rows as BlazeMeter generates them (data source and generator functions).
    gm = copy.deepcopy(model)
    gm["entities"][ENTITY]["repeat"] = a.rows
    gm["entities"][ENTITY]["targets"] = {"defaultCsv": ent["targets"]["defaultCsv"]}
    gen = call("POST", f"{TDM}/workspaces/{a.workspace}/testdata/generate?entityName={ENTITY}",
               {"data": {"type": "datamodel", "attributes": {"model": gm, "context": _csv_context(a.test)}}})
    rows = gen.get("result") or gen.get(ENTITY) or []
    # 2. The create steps (the publish before a run).
    res = _publish(a.workspace, rows, pc["config"][ENTITY]["create"], ent, tgt)
    made = [r.get("updatedModel") or {} for r in res.get("responses", [])]
    for i, r in enumerate(res.get("responses", [])):
        st = [s["httpResponse"].get("status") for s in r.get("steps", [])]
        print(f"publish row {i}: HTTP {st} -> {json.dumps(_row_view(made[i]))}")
    if a.keep:
        print("Kept the packs (--keep). Delete them with DELETE /qe/test-data/v1/packs/{packId}.")
        return
    # 3. The delete steps (the unpublish after a run).
    res = _publish(a.workspace, made, pc["config"][ENTITY]["delete"], ent, tgt)
    for i, r in enumerate(res.get("responses", [])):
        for s in r.get("steps", []):
            data = s["httpResponse"].get("data")
            status = data.get("status") if isinstance(data, dict) else None
            print(f"unpublish row {i}: {s['httpRequest']['method']} HTTP {s['httpResponse'].get('status')} pack status {status}")


def _master_summary(master_id: int) -> dict:
    m = call("GET", f"{BZM}/masters/{master_id}")["result"]
    agg = call("GET", f"{BZM}/masters/{master_id}/reports/aggregatereport/data").get("result") or []
    labels = {r.get("labelName"): {"samples": r.get("samples"), "errors": r.get("errorsCount"),
                                   "p95": r.get("95line"), "avg": round(r.get("avgResponseTime") or 0)}
              for r in agg}
    return {"masterId": master_id, "status": m.get("reportStatus") or m.get("status"),
            "created": m.get("created"), "ended": m.get("ended"), "labels": labels}


def cmd_run(a: argparse.Namespace) -> None:
    master = call("POST", f"{BZM}/tests/{a.test}/start")["result"]
    mid = master["id"]
    print(f"started master {mid}")
    if a.no_wait:
        return
    last = None
    while True:
        st = call("GET", f"{BZM}/masters/{mid}/status").get("result") or {}
        s = st.get("status")
        if s != last:
            print(f"{time.strftime('%H:%M:%S')} {s}")
            last = s
        if s == "ENDED":
            break
        time.sleep(15)
    print(json.dumps(_master_summary(mid), indent=1))


def _master_test_files(master_id: int) -> dict[str, str]:
    """Files that the Test Data step writes for a run: blazedata-api-publish.log,
    blazedata-api-unpublish.log, the generated CSV files and the changed Taurus file."""
    res = call("GET", f"{BZM}/masters/{master_id}/files")["result"]["master"]
    out: dict[str, str] = {}
    for t in (res.get("files") or {}).get("tests") or []:
        for f in t.get("files") or []:
            out[f["name"]] = f["link"]
    return out


def _fetch(link: str) -> str:
    with urllib.request.urlopen(link, timeout=60) as r:
        return r.read().decode("utf-8", "replace")


def cmd_check(a: argparse.Namespace) -> None:
    import re
    print(json.dumps(_master_summary(a.master), indent=1))
    files = _master_test_files(a.master)
    print("test data files of the run:", ", ".join(sorted(files)) or "none")
    pack_ids: list[str] = []
    for name in ("blazedata-api-publish.log", "blazedata-api-unpublish.log"):
        if name not in files:
            print(f"--- {name}: missing")
            continue
        text = _fetch(files[name])
        rows = text.count("Api request for row")
        codes = re.findall(r"Response status:\n(\d{3})", text)
        found = re.findall(r'"packId": "(pk-[a-z0-9]{6})"', text)
        pack_ids = list(dict.fromkeys(pack_ids + found))
        fails = [ln for ln in text.splitlines() if re.search(r"Error|Marking test as failed|Skipping data row", ln)]
        print(f"--- {name}: {rows} rows, response codes {codes}, packs {sorted(set(found))}")
        for ln in fails[:10]:
            print("   ", ln[:200])
    if CSV_FILE in files:
        lines = _fetch(files[CSV_FILE]).splitlines()
        print(f"--- {CSV_FILE}: {len(lines) - 1} rows, header {lines[0] if lines else ''}")
    gw, key = gateway_url(a.env), test_data_key(a.env)
    for pid in pack_ids:
        req = urllib.request.Request(f"{gw}/qe/test-data/v1/packs/{pid}", headers={"X-Test-Data-Key": key})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                d = json.loads(r.read())
            print(f"pack {pid}: {d.get('status')} created {d.get('createdAt')} "
                  f"teardown {(d.get('teardown') or {}).get('at')}")
        except urllib.error.HTTPError as e:
            print(f"pack {pid}: HTTP {e.code}")


def cmd_remove(a: argparse.Namespace) -> None:
    test = get_test(a.test)
    deps = test.get("dependencies")
    refs = []
    if isinstance(deps, dict) and deps.get("data"):
        for ent in deps["data"].get("entities", {}).values():
            refs += [t["publishConfigurationName"] for t in (ent.get("targets") or {}).values()
                     if t.get("type") == "apiPublish"]
        deps.pop("data")
        put_dependencies(a.test, deps or [])
        print(f"removed the test data model from test {a.test}")
    name = f"{ASSET_PREFIX}{a.test}"
    pkg = find_package(a.workspace, name)
    if pkg:
        asset = find_asset(a.workspace, pkg["id"], name)
        if asset:
            call("DELETE", f"{AR}/workspaces/{a.workspace}/assets/{asset['id']}")
        call("DELETE", f"{AR}/workspaces/{a.workspace}/packages/{pkg['id']}")
        print(f"deleted the orchestration asset and package {name}")
    if a.delete_test:
        call("DELETE", f"{BZM}/tests/{a.test}")
        print(f"deleted test {a.test}")


def main(argv: Optional[list[str]] = None) -> int:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--workspace", type=int, default=int(os.environ.get("BZM_WORKSPACE", 2194183)))
    p.add_argument("--project", type=int, default=int(os.environ.get("BZM_PROJECT", 2613758)))
    p.add_argument("--env", default=os.environ.get("DRIVELINK_ENV", "drivelink-vs"))
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("create-test")
    s.add_argument("--name", required=True)
    s.add_argument("--copy-from", type=int, default=16078709)
    s.add_argument("--users", type=int, default=2)
    s.add_argument("--hold", default="1m")
    s.add_argument("--ramp", default="10s")
    s.add_argument("--location", default="us-east4-a")
    s = sub.add_parser("upload")
    s.add_argument("--test", type=int, required=True)
    s.add_argument("--users", type=int, default=2)
    s.add_argument("--hold", default="1m")
    s.add_argument("--ramp", default="10s")
    s.add_argument("--location", default="us-east4-a")
    s = sub.add_parser("apply")
    s.add_argument("--test", type=int, required=True)
    s.add_argument("--users", type=int)
    for name in ("show", "preview", "run", "remove"):
        s = sub.add_parser(name)
        s.add_argument("--test", type=int, required=True)
        if name == "run":
            s.add_argument("--no-wait", action="store_true")
        if name == "remove":
            s.add_argument("--delete-test", action="store_true")
    s = sub.add_parser("dry-run")
    s.add_argument("--test", type=int, required=True)
    s.add_argument("--rows", type=int, default=1)
    s.add_argument("--keep", action="store_true")
    s = sub.add_parser("check")
    s.add_argument("--master", type=int, required=True)
    a = p.parse_args(argv)
    fn = {"create-test": cmd_create_test, "upload": cmd_upload, "apply": cmd_apply, "show": cmd_show, "preview": cmd_preview,
          "dry-run": cmd_dry_run, "run": cmd_run, "check": cmd_check, "remove": cmd_remove}[a.cmd]
    try:
        fn(a)
    except ApiError as e:
        print(f"error: {e}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
