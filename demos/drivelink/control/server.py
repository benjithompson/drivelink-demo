"""DriveLink in Demo Control: the server plug-in of the DriveLink demo.

Owner: Platform Engineering for the DriveLink teams. ../demo.json describes DriveLink (its services, its virtual
services, its state keys). This plug-in adds the DriveLink catalog (BlazeMeter tests, Perfecto suites, API Monitoring,
data pack templates, the parts that run alone) and the DriveLink actions. Each action runs one CLI command:
"platform/bin/env up|pack|isolate|down" or "platform/bin/env run drivelink <test>" (the tests of ../demo.json; the BlazeMeter
tests and the Perfecto AI suites are the options of its tests "bzm" and "pat"). Control (demo-control: control/demo_manifests.py)
calls bind(server, manifest), then catalog_top(), env_fields(props), parts(), bzm_test_ids(), apimon_tests() and
action(name, p) for the actions that control.actions lists.
"""
from __future__ import annotations


S = None      # the server module
M: dict = {}  # the manifest

REPO_URL = "https://github.com/benjithompson/drivelink-demo"
CONTROL_URL = "https://github.com/benjithompson/demo-control"  # Demo Control holds the workflows that you start by hand
PROJECT = 2613758  # BlazeMeter project "DriveLink"
# The BlazeMeter tests and the Perfecto AI suites are the options of the tests "bzm" and "pat" of the manifest
# (set by bind()). BZM_TESTS: id, name, description, entry node on the map.
BZM_TESTS: list[tuple[int, str, str, str]] = []
BZM_BY_ID: dict = {}
PAT_SUITES: list[tuple[int, str]] = []
PAT_BY_ID: dict = {}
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
WORKFLOWS = {"perfecto": f"{CONTROL_URL}/actions/workflows/drivelink-run-tests.yml",          # links
             "pipeline": f"{REPO_URL}/actions/workflows/continuous-testing.yml",
             "blazemeter": f"{CONTROL_URL}/actions/workflows/drivelink-blazemeter-tests.yml"}
PACK_TEMPLATES = ["ev-owner", "ice-owner", "two-car-household", "fleet", "agent"]
PARTS: dict = {}  # part -> port, from environment.parts of the manifest (set by bind())


def bind(server_module, manifest: dict) -> None:
    global S, M
    S, M = server_module, manifest
    PARTS.update({k: v["port"] for k, v in manifest["environment"]["parts"].items()})

    def options(test: str) -> list[dict]:
        return next(t for t in manifest["tests"] if t["key"] == test)["params"][0]["options"]
    BZM_TESTS[:] = [(int(o["value"]), o["label"], o["desc"], o["entry"]) for o in options("bzm")]
    BZM_BY_ID.update({t[0]: t for t in BZM_TESTS})
    PAT_SUITES[:] = [(int(o["value"]), o["label"]) for o in options("pat")]
    PAT_BY_ID.update(PAT_SUITES)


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
            "workflows": WORKFLOWS,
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
    BadRequest, start_job, run_cmd, need_env = S.BadRequest, S.start_job, S.run_cmd, S.need_env
    ENV_CMD = S.ENV_CMD

    def run(key: str, *args: str, timeout: int | None = None):
        """A test of the manifest, the same as "platform/bin/env run drivelink <key> <args>"."""
        t = next(x for x in M["tests"] if x["key"] == key)
        return lambda j: run_cmd(j, [ENV_CMD, "run", "drivelink", key, *args], timeout=timeout or int(t.get("timeout", 600)) + 60)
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
        S.SCRUB.vals = S.secret_values()  # the test data key of this environment is then scrubbed from the log
        return start_job(name, f"API tests on {n}", {"type": "api", "env": n}, f"test:api:{n}", run("api", "--name", n, timeout=960))
    if name == "test.web":
        n, target = need_env(p), str(p.get("target", "local"))
        if target not in ("local", "perfecto"):
            raise BadRequest("Unknown browser.")
        where = "Perfecto" if target == "perfecto" else "local Chromium"
        return start_job(name, f"Care Console web flow on {n} · {where}", {"type": "web", "env": n, "target": target},
                         f"test:web:{n}", run("care-web", "--name", n, "--target", target))
    if name == "test.part":
        part = str(p.get("part", ""))
        if not any(t["key"] == f"part-{part}" for t in M["tests"]):
            raise BadRequest("This part has no isolated test suite.")
        return start_job(name, f"Tests of {part} alone", {"type": "part-test", "part": part}, f"test:part:{part}", run(f"part-{part}"))
    if name == "test.conformance":
        which = str(p.get("which", ""))
        t = next((x for x in M["tests"] if x["key"] == f"conformance-{which}"), None)
        if not t:
            raise BadRequest("Unknown suite.")
        return start_job(name, t["title"], {"type": "conformance", "which": which}, f"test:conf:{which}", run(t["key"]))
    if name == "bzm.run":
        tid = int(p.get("test", 0))
        if tid not in BZM_BY_ID:
            raise BadRequest("Unknown BlazeMeter test.")
        if not S.bzm_key():
            raise BadRequest("No BlazeMeter API key: put api-key.json in SECRETS_DIR.")
        t = BZM_BY_ID[tid]
        return start_job(name, f"BlazeMeter · {t[1]}", {"type": "load", "entry": t[3], "test": tid}, "bzm", run("bzm", "--test", str(tid)))
    if name == "apimon.run":
        url, tok = S.read_text("api-testing-trigger-url.txt"), S.read_text("api-testing-token.txt")
        if not (url and tok):
            raise BadRequest("API Monitoring needs api-testing-trigger-url.txt and api-testing-token.txt.")
        return start_job(name, "API Monitoring · bucket DriveLink", {"type": "apimon"}, "apimon", run("apimon"))
    if name == "pat.run":
        sid = int(p.get("suite", 0))
        if sid not in PAT_BY_ID:
            raise BadRequest("Unknown suite.")
        local = bool(S.pat_authorization())
        if not (local or S.gh_ready()):
            raise BadRequest("Perfecto AI needs pat-api-token.txt, pat-authorization.txt, PAT_AUTHORIZATION, or a signed-in gh.")
        label = f"Perfecto AI · suite {sid} {PAT_BY_ID[sid]}" + ("" if local else " (GitHub Actions)")
        return start_job(name, label, {"type": "perfecto"}, "pat", run("pat", "--suite", str(sid)))
    if name == "pipeline.run":
        if not S.gh_ready():
            raise BadRequest("The pipeline needs a signed-in gh (gh auth login).")
        return start_job(name, "Continuous testing pipeline (GitHub Actions)", {"type": "pipeline"}, "pipeline", run("pipeline"))
    raise BadRequest("Unknown action.")
