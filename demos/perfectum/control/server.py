"""Perfectum in Demo Control: the server plug-in of the Perfectum demo.

Owner: the Perfectum demo. ../demo.json describes everything that Demo Control runs: on or off in an environment, the
seam of the Patient API, the virtual service, the tests, the resets and the commands of the Demo Apps
(../tools/demo_apps.py). Each one is also a CLI command: platform/bin/env run perfectum <command>. This plug-in only
reads the state of the two Demo Apps on this Mac for the page. The Demo Apps are separate projects. Their folders come from
control.local.properties of demo-control (gitignored), never from a tracked file:

    PERFECTUM_WEBAPP_DIR=/path/to/the/web/demo/app
    PERFECTUM_MOBILEAPP_DIR=/path/to/the/android/demo/app

The same keys in the process environment win. Control (demo-control: control/demo_manifests.py) calls bind(server, manifest),
then catalog(), state(envs) and secrets().
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import demo_apps as DA  # noqa: E402  (the commands of the Demo Apps: APK paths, the APK note, the Perfecto settings)

S = None  # the server module, set by bind()
M: dict = {}  # the manifest

VS_KEY = "patient-api"  # the key of the cloud service in virtualServices of the manifest
WEB_PORT = 3100


def bind(server_module, manifest: dict) -> None:
    global S, M
    S, M = server_module, manifest


# --- local settings -------------------------------------------------------------------------------

def _local() -> dict:
    return S.read_props(S.ROOT / "control.local.properties")


def app_dir(which: str) -> Path | None:
    key = {"web": "PERFECTUM_WEBAPP_DIR", "mobile": "PERFECTUM_MOBILEAPP_DIR"}[which]
    v = os.environ.get(key) or _local().get(key, "")
    p = Path(v).expanduser() if v else None
    return p if p and p.is_dir() else None


def web_state_dir(web: Path) -> Path:
    """The state folder of scripts/demo.mjs of the Web Demo App (server and tunnel PIDs, tunnel.json). It is outside
    the app folder, because OneDrive locks files while it syncs them. DEMO_STATE_DIR wins, as in demo.mjs."""
    v = os.environ.get("DEMO_STATE_DIR") or _local().get("PERFECTUM_WEB_STATE_DIR", "")
    if v:
        return Path(v).expanduser()
    new = Path.home() / ".local/state/perfectum-maichart-demo"
    return new if new.is_dir() or not (web / ".demo").is_dir() else web / ".demo"


def vs_url() -> str:
    """The cloud service base URL (without the API path), from urlSecret in the manifest. Read on the server only."""
    return S.MF.vs_url(VS_KEY)


def secrets() -> list[str]:
    """Values that must never reach the page or a log: the URLs in the Demo App settings files. The server already
    scrubs every value of secrets.properties, the cloud service URL too."""
    out = []
    web, mob = app_dir("web"), app_dir("mobile")
    if web:
        out += list(S.read_props(web / ".env.local").values())
    if mob:
        out += [v for k, v in S.read_props(mob / "perfectum.properties").items() if k.endswith("_URL")]
    return [v for v in out if v and "://" in v]


# --- state ----------------------------------------------------------------------------------------

def _web_source(url: str, envs: list[dict], cloud: str) -> dict:
    """Which data source the Web Demo App uses. The URL itself never leaves the server."""
    if not url:
        return {"source": "browser"}
    if cloud and url.startswith(cloud):
        return {"source": "cloud"}
    m = re.match(r"https?://(?:localhost|127\.0\.0\.1):(\d+)/", url)
    if m:
        port = int(m.group(1))
        e = next((x for x in envs if x["port"] == port and x["kind"] == "full"), None)
        if e:
            return {"source": "local", "env": e["name"]}
        return {"source": "local", "env": "", "note": f"port {port}"}
    return {"source": "other"}


def _adb(mob: Path) -> str:
    sdk = S.read_props(mob / "local.properties").get("sdk.dir") or os.environ.get("ANDROID_HOME", "")
    p = Path(sdk) / "platform-tools" / "adb"
    return str(p) if sdk and p.is_file() else ""


DEVICES: dict = {}  # the last "adb devices" answer: the page polls every 3 s, adb needs not answer that often


def _devices(adb: str, max_age: float = 10) -> list[dict]:
    if not adb:
        return []
    if DEVICES.get("adb") == adb and time.time() - DEVICES["at"] < max_age:
        return DEVICES["rows"]
    try:
        out = subprocess.run([adb, "devices", "-l"], capture_output=True, text=True, timeout=5).stdout
    except (OSError, subprocess.TimeoutExpired):
        return []
    rows = []
    for line in out.splitlines()[1:]:
        parts = line.split()
        if len(parts) >= 2 and parts[1] == "device":
            model = next((x.split(":", 1)[1] for x in parts if x.startswith("model:")), parts[0])
            rows.append({"serial": parts[0], "model": model.replace("_", " "), "emulator": parts[0].startswith("emulator-")})
    DEVICES.update(adb=adb, at=time.time(), rows=rows)
    return rows


def _apk(kind: str) -> dict | None:
    f = DA.apk(kind)
    if not f.is_file():
        return None
    st = f.stat()
    return {"built": st.st_mtime, "mb": round(st.st_size / 1e6, 1)}


def state(envs: list[dict]) -> dict:
    web, mob, cloud = app_dir("web"), app_dir("mobile"), vs_url()
    w: dict = {"configured": bool(web)}
    if web:
        sd = web_state_dir(web)
        tun = {}
        try:
            tun = json.loads((sd / "tunnel.json").read_text())
        except (OSError, ValueError):
            pass
        sup = S.pid_alive(sd / "tunnel-supervisor.pid")
        open_ = sup and bool(tun.get("url"))
        code = S.http_code(f"http://127.0.0.1:{WEB_PORT}/login", 2)
        w.update({
            "server": S.pid_alive(sd / "server.pid") or code == 200, "code": code,
            **_web_source(S.read_props(web / ".env.local").get("PERFECTUM_API_URL", ""), envs, cloud),
            # Login design of the A/B test: PERFECTUM_LOGIN_DESIGN in .env.local, a (default) or b.
            "loginDesign": "b" if S.read_props(web / ".env.local").get("PERFECTUM_LOGIN_DESIGN", "").strip().lower() == "b" else "a",
            "tunnel": {"open": open_, "url": tun.get("url", "") if open_ else "", "restarts": tun.get("restarts", 0),
                       "since": tun.get("since", ""), "starting": sup and not tun.get("url")},
        })
    m: dict = {"configured": bool(mob)}
    if mob:
        props, adb, ps = S.read_props(mob / "perfectum.properties"), _adb(mob), DA.perfecto_settings(S.SECRETS_DIR)
        cloud_set = bool(props.get("PERFECTUM_API_CLOUD_URL"))
        m.update({
            "source": props.get("PERFECTUM_DATA_SOURCE") or ("Cloud" if cloud_set else "Device"),
            "cloudSet": cloud_set, "release": _apk("release"), "debug": _apk("debug"),
            "devices": _devices(adb), "adb": bool(adb),
            "perfecto": bool(ps["token"] and (_local().get("PERFECTUM_PERFECTO_FOLDER") or ps["folder"])), "perfectoName": DA.PERFECTO_APK,
            "apkNote": DA.read_note(),
        })
    return {"web": w, "mobile": m, "cloud": bool(cloud)}


# --- catalog --------------------------------------------------------------------------------------

def catalog() -> dict:
    return {"webPort": WEB_PORT, "sources": DA.SOURCES, "phoneSources": DA.PHONE_SOURCES}
