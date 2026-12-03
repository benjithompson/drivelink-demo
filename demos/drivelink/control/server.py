"""DriveLink in Demo Control: the server plug-in of the DriveLink demo.

Owner: Platform Engineering for the DriveLink teams. ../demo.json describes DriveLink with the sections of the demo
contract (AGENTS.md of demo-control): its environment, its seams, its virtual services, its tests, its BlazeMeter
tests, its Perfecto suites, its API Monitoring buckets and its pipelines. Demo Control runs all of them, the same way
as for every demo. This plug-in adds only what is special to DriveLink: the parts that run alone (isolated services,
"bin/env isolate|down") and the seam fields that the DriveLink diagram reads. Control (demo-control:
control/demo_manifests.py) calls bind(server, manifest), then catalog(), env_fields(props), parts() and action(name, p)
for the actions that control.actions lists.
"""
from __future__ import annotations


S = None      # the server module
M: dict = {}  # the manifest
PARTS: dict = {}  # part -> port, from environment.parts of the manifest (set by bind())


def bind(server_module, manifest: dict) -> None:
    global S, M
    S, M = server_module, manifest
    PARTS.update({k: v["port"] for k, v in manifest["environment"]["parts"].items()})


# --- hooks ----------------------------------------------------------------------------------------

def parts() -> dict:
    return PARTS


def catalog() -> dict:
    """The keys that the DriveLink page module reads in its manifest (m.plugin)."""
    return {"parts": [{"part": k, "port": v} for k, v in PARTS.items()]}


def env_fields(props: dict) -> dict:
    """The DriveLink seams of an environment, as the diagram reads them."""
    return {"upstreams": props.get("UPSTREAM_MODE", "local"), "gateway": props.get("GATEWAY_MODE", "services"),
            "groups": props.get("GATEWAY_VIRTUAL_GROUPS", ""), "careApi": props.get("CARE_API_MODE", "services"),
            # A service that is not built yet: an older state file follows the partner choice.
            "batteryInsights": props.get("BATTERY_INSIGHTS_MODE") or props.get("UPSTREAM_MODE", "local")}


# --- actions --------------------------------------------------------------------------------------

def action(name: str, p: dict):
    BadRequest, start_job, run_cmd, ENV_CMD = S.BadRequest, S.start_job, S.run_cmd, S.ENV_CMD
    if name in ("part.up", "part.down"):
        part = str(p.get("part", ""))
        if part not in PARTS:
            raise BadRequest("Unknown part.")
        if name == "part.up":
            return start_job(name, f"Start {part} alone", {"type": "part", "part": part}, f"env:iso-{part}",
                             lambda j: run_cmd(j, [ENV_CMD, "isolate", part, "--port", str(PARTS[part])], timeout=900))
        return start_job(name, f"Stop {part} alone", {"type": "part", "part": part}, f"env:iso-{part}",
                         lambda j: run_cmd(j, [ENV_CMD, "down", "--name", f"iso-{part}"]))
    if name == "test.part":  # the test part-<part> of the manifest: bin/env run drivelink part-<part>
        part = str(p.get("part", ""))
        t = next((x for x in M["tests"] if x["key"] == f"part-{part}"), None)
        if not t:
            raise BadRequest("This part has no isolated test suite.")
        return start_job(name, f"Tests of {part} alone", {"type": "part-test", "part": part}, f"test:part:{part}",
                         lambda j: run_cmd(j, [ENV_CMD, "run", "drivelink", t["key"]], timeout=int(t.get("timeout", 600)) + 60))
    raise BadRequest("Unknown action.")
