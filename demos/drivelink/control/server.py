"""DriveLink in Demo Control: the server plug-in of the DriveLink demo.

Owner: Platform Engineering for the DriveLink teams. ../demo.json describes DriveLink (its services, its virtual
services, its state keys). This plug-in adds the DriveLink catalog (BlazeMeter tests, Perfecto suites, API Monitoring,
data pack templates, the parts that run alone) and the DriveLink actions. Control (demo-control: control/demo_manifests.py)
calls bind(server, manifest), then catalog_top(), env_fields(props), parts(), bzm_test_ids(), apimon_tests() and
action(name, p) for the actions that control.actions lists.

The scripts run from HOME, the root of the DriveLink repository (manifest "home").
"""
from __future__ import annotations

import sys
from pathlib import Path

S = None      # the server module
M: dict = {}  # the manifest
HOME: Path = Path(".")

REPO_URL = "https://github.com/benjithompson/drivelink-demo"
PROJECT = 2613758  # BlazeMeter project "DriveLink"
BZM_TESTS = [
    # id, name, description, entry node on the map
    (16078709, "drivelink-gateway-journey", "Customer journey · cloud engines through the tunnel", "tun"),
    (16078760, "drivelink-gateway-journey-opl", "Customer journey · private location, no tunnel", "pl"),
    (16078836, "drivelink-gateway-journey-tdo", "Customer journey · one data pack per user (Test Data)", "tun"),
    (15970009, "drivelink-api-ci", "App traffic to drivelink-proto · CI size", "proto"),
    (15966561, "drivelink-api-load", "App traffic to drivelink-proto · demo size", "proto"),
]
BZM_BY_ID = {t[0]: t for t in BZM_TESTS}
PAT_SUITES = [(587, "DriveLink – CI"), (584, "DriveLink – Smoke"), (583, "DriveLink – Core")]
PAT_BY_ID = dict(PAT_SUITES)
# BlazeMeter API Monitoring: bucket key, name, what it checks, tests (id, name). The keys and ids are not secrets:
# the trigger URLs and the token are (api-testing-trigger-url.txt, api-testing-token.txt).
APIMON_BUCKETS = [
    ("1wvb0vzyyuid", "DriveLink", "The mobile API virtual service (drivelink-proto)",
     [("804b3799-f847-4716-ab37-3e75af325d71", "API smoke: sign in, vehicles, status"),
      ("7c6a06d0-e0b9-4050-8fca-c101b0c52925", "Virtual service health")]),
    ("qd3rl07unqms", "DriveLink gateway", "The real services behind the public gateway",
     [("9082eafd-0208-44e7-8dca-993382fe43fc", "DriveLink journey (gateway)"),
      ("080a815d-548d-4fca-add0-d8b416327ed9", "Gateway health")]),
]
APIMON_UI = "https://www.runscope.com/radar"
PERFECTO_REPORTING = "https://demo.app.perfectomobile.com/reporting/library"
AUTONOMOUS_APP = "https://demo.autonomous-testing.perforce.com/application/227"
WORKFLOWS = {"perfecto": "run-tests.yml", "pipeline": "continuous-testing.yml", "blazemeter": "blazemeter-tests.yml"}
PACK_TEMPLATES = ["ev-owner", "ice-owner", "two-car-household", "fleet", "agent"]
PARTS: dict = {}  # part -> port, from environment.parts of the manifest (set by bind())


def bind(server_module, manifest: dict) -> None:
    global S, M, HOME
    S, M = server_module, manifest
    HOME = (manifest["_dir"] / manifest.get("home", ".")).resolve()
    PARTS.update({k: v["port"] for k, v in manifest["environment"]["parts"].items()})


def _bzm_ui() -> str:
    return S.bzm_project_url(PROJECT)


# --- hooks ----------------------------------------------------------------------------------------

def parts() -> dict:
    return PARTS


def bzm_test_ids() -> list[int]:
    return [t[0] for t in BZM_TESTS]


def apimon_tests() -> list[tuple[str, str]]:
    return [(b[0], t[0]) for b in APIMON_BUCKETS for t in b[3]]


def env_fields(props: dict) -> dict:
    """The DriveLink seams of an environment, as the page reads them."""
    return {"upstreams": props.get("UPSTREAM_MODE", "local"), "gateway": props.get("GATEWAY_MODE", "services"),
            "groups": props.get("GATEWAY_VIRTUAL_GROUPS", ""), "careApi": props.get("CARE_API_MODE", "services"),
            # A service that is not built yet: an older state file follows the partner choice.
            "batteryInsights": props.get("BATTERY_INSIGHTS_MODE") or props.get("UPSTREAM_MODE", "local")}


def catalog_top() -> dict:
    """The catalog keys that the DriveLink page module reads at the top level of /api/catalog."""
    ui = _bzm_ui()
    return {
        "virtualServices": [{k: v[k] for k in ("key", "name", "id", "node", "group", "for")} for v in M["virtualServices"]],
        "bzmTests": [{"id": t[0], "name": t[1], "description": t[2], "entry": t[3], "url": f"{ui}/tests/{t[0]}" if ui else ""} for t in BZM_TESTS],
        "patSuites": [{"id": s, "name": n} for s, n in PAT_SUITES],
        "packTemplates": PACK_TEMPLATES,
        "parts": [{"part": k, "port": v} for k, v in PARTS.items()],
        "apimon": [{"bucket": b[0], "name": b[1], "checks": b[2], "url": f"{APIMON_UI}/{b[0]}",
                    "tests": [{"id": t[0], "name": t[1], "url": f"{APIMON_UI}/{b[0]}/{t[0]}/overview"} for t in b[3]]}
                   for b in APIMON_BUCKETS],
        "reportLinks": {
            "perfectoReporting": PERFECTO_REPORTING, "autonomous": AUTONOMOUS_APP,
            "workflows": {k: f"{REPO_URL}/actions/workflows/{v}" for k, v in WORKFLOWS.items()},
            "tdoTest": f"{ui}/tests/16078836",
        },
        "links": {
            "perfecto": "https://demo.app.perfectomobile.com",
            "autonomous": AUTONOMOUS_APP,
            "blazemeter": ui,
            "github": f"{REPO_URL}/actions",
        },
    }


# --- actions --------------------------------------------------------------------------------------

def action(name: str, p: dict):
    BadRequest, start_job, run_cmd, need_env, env_port, env_key = S.BadRequest, S.start_job, S.run_cmd, S.need_env, S.env_port, S.env_key
    ENV_CMD = S.ENV_CMD
    py = sys.executable
    uv = ["uv", "run", "--quiet"]
    if name == "env.modes":
        n = need_env(p)
        up, gw, care = str(p.get("upstreams", "")), str(p.get("gateway", "")), str(p.get("careApi", ""))
        bat = str(p.get("batteryInsights", "") or up)
        if up not in ("local", "virtual") or gw not in ("services", "virtual") or care not in ("services", "virtual") or bat not in ("local", "virtual"):
            raise BadRequest("Unknown seam mode.")
        words = {"virtual": "virtual", "services": "real", "local": "stand-in"}
        label = (f"Virtual services of {n}: mobile API {words[gw]}, Care API {words[care]}, "
                 f"upstream dependencies {words[up]}, battery-insights {words[bat]}")
        return start_job(name, label, {"type": "env", "env": n, "seams": True}, f"env:{n}",
                         lambda j: run_cmd(j, [ENV_CMD, "up", "--name", n, "--upstreams", up, "--gateway", gw,
                                               "--care-api", care, "--battery-insights", bat], timeout=1500))
    if name == "env.pack":
        n, t = need_env(p), str(p.get("template", "ev-owner"))
        if t not in PACK_TEMPLATES:
            raise BadRequest("Unknown template.")
        return start_job(name, f"Data pack {t} in {n}", {"type": "pack", "env": n}, f"pack:{n}",
                         lambda j: run_cmd(j, [ENV_CMD, "pack", t, "--name", n, "--ttl", "120", "--label", "demo-control"]))
    if name in ("part.up", "part.down"):
        part = str(p.get("part", ""))
        if part not in PARTS:
            raise BadRequest("Unknown part.")
        if name == "part.up":
            return start_job(name, f"Start {part} alone", {"type": "part", "part": part}, f"env:iso-{part}",
                             lambda j: run_cmd(j, [ENV_CMD, "isolate", part, "--port", str(PARTS[part])], timeout=900))
        return start_job(name, f"Stop {part} alone", {"type": "part", "part": part}, f"env:iso-{part}",
                         lambda j: run_cmd(j, [ENV_CMD, "down", "--name", f"iso-{part}"]))
    if name == "test.api":
        n = need_env(p)

        def fn(j):
            key = env_key(n)
            return run_cmd(j, uv + ["--with-requirements", "requirements.txt", "pytest", "-n", "4", "-m", "not slow", "-q",
                                    "-p", "no:cacheprovider"], cwd=HOME / "quality-engineering" / "api-tests",
                           env={"GATEWAY_URL": f"http://localhost:{env_port(n)}", "TEST_DATA_KEY": key}, timeout=900)
        return start_job(name, f"API tests on {n}", {"type": "api", "env": n}, f"test:api:{n}", fn)
    if name == "test.part":
        part = str(p.get("part", ""))
        folder = {"care-bff": "customer-care/tests/isolated", "vehicle-service": "connected-vehicle/tests/isolated"}.get(part)
        if not folder:
            raise BadRequest("This part has no isolated test suite.")
        return start_job(name, f"Tests of {part} alone", {"type": "part-test", "part": part}, f"test:part:{part}",
                         lambda j: run_cmd(j, uv + ["--with", "pytest", "pytest", folder, "-q", "-p", "no:cacheprovider"], cwd=HOME,
                                           env={"ISOLATED_URL": f"http://localhost:{PARTS[part]}"}, timeout=600))
    if name == "test.conformance":
        which = str(p.get("which", ""))
        script = {"partners": "quality-engineering/virtual-services/upstreams/sv.py",
                  "internal": "quality-engineering/virtual-services/internal/build.py"}.get(which)
        if not script:
            raise BadRequest("Unknown suite.")
        label = "Contract checks · partner virtual services" if which == "partners" else "Contract checks · internal virtual services"
        return start_job(name, label, {"type": "conformance", "which": which}, f"test:conf:{which}",
                         lambda j: run_cmd(j, uv + ["--with", "pytest", "python3", script, "test", "-q", "-p", "no:cacheprovider"], cwd=HOME, timeout=900))
    if name == "bzm.run":
        tid = int(p.get("test", 0))
        if tid not in BZM_BY_ID:
            raise BadRequest("Unknown BlazeMeter test.")
        k = S.bzm_key()
        if not k:
            raise BadRequest("No BlazeMeter API key: put api-key.json in the repository root.")
        t = BZM_BY_ID[tid]
        return start_job(name, f"BlazeMeter · {t[1]}", {"type": "load", "entry": t[3], "test": tid}, "bzm",
                         lambda j: run_cmd(j, [py, "quality-engineering/performance/ci/blazemeter_load.py"], cwd=HOME,
                                           env={"BLAZEMETER_API_KEY_ID": k[0], "BLAZEMETER_API_KEY_SECRET": k[1],
                                                "BLAZEMETER_TEST_ID": str(tid), "TIMEOUT_S": "1500"}, timeout=1600))
    if name == "apimon.run":
        url, tok = S.read_text("api-testing-trigger-url.txt"), S.read_text("api-testing-token.txt")
        if not (url and tok):
            raise BadRequest("API Monitoring needs api-testing-trigger-url.txt and api-testing-token.txt.")
        return start_job(name, "API Monitoring · bucket DriveLink", {"type": "apimon"}, "apimon",
                         lambda j: run_cmd(j, [py, "quality-engineering/api-tests/ci/api_monitoring.py"], cwd=HOME,
                                           env={"BZM_APITEST_TRIGGER_URL": url, "BZM_APITEST_TOKEN": tok}, timeout=400))
    if name == "pat.run":
        sid = int(p.get("suite", 0))
        if sid not in PAT_BY_ID:
            raise BadRequest("Unknown suite.")
        label = f"Perfecto AI · suite {sid} {PAT_BY_ID[sid]}"
        auth = S.pat_authorization()
        if auth:
            return start_job(name, label, {"type": "perfecto"}, "pat",
                             lambda j: run_cmd(j, [py, "mobile/tests/ci/pat_suite.py"], cwd=HOME,
                                               env={"PAT_AUTHORIZATION": auth, "PAT_SUITE_ID": str(sid)}, timeout=1800))
        if not S.gh_ready():
            raise BadRequest("Perfecto AI needs pat-api-token.txt, pat-authorization.txt, PAT_AUTHORIZATION, or a signed-in gh.")
        return start_job(name, label + " (GitHub Actions)", {"type": "perfecto"}, "pat",
                         S.gh_workflow_job("run-tests.yml", {"target": "perfecto", "suite": f"{sid} · {PAT_BY_ID[sid]}"}, cwd=HOME))
    if name == "pipeline.run":
        if not S.gh_ready():
            raise BadRequest("The pipeline needs a signed-in gh (gh auth login).")
        return start_job(name, "Continuous testing pipeline (GitHub Actions)", {"type": "pipeline"}, "pipeline",
                         S.gh_workflow_job("continuous-testing.yml", {}, cwd=HOME))
    raise BadRequest("Unknown action.")
