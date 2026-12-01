"""Perfectum in Demo Control: the server plug-in of the Perfectum demo.

Owner: the Perfectum demo. ../demo.json describes the generic parts (on or off in an environment, the seam of the
Patient API, the virtual service, the conformance suites, the reseed), and Demo Control runs them. This plug-in
adds what is special to Perfectum: the two Demo Apps on this Mac, the reset of single Demo Patients through the API,
and the upload of the Android APK to Perfecto. The Demo Apps are separate projects. Their folders come from
control.local.properties at the root of the DriveLink repository (gitignored), never from a tracked file:

    PERFECTUM_WEBAPP_DIR=/path/to/the/web/demo/app
    PERFECTUM_MOBILEAPP_DIR=/path/to/the/android/demo/app

The same keys in the process environment win. Control (demo-control: control/demo_manifests.py) calls bind(server, manifest),
then catalog(), state(envs), secrets() and action(name, p) for the actions that start with "pf.".
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import time
from pathlib import Path

S = None  # the server module, set by bind()
M: dict = {}  # the manifest

API_PATH = "/perfectum/api/v1"
WEB_PORT = 3100
SOURCES = {"browser": "This browser", "local": "Local service", "cloud": "Cloud service"}
PHONE_SOURCES = {"Device": "This phone", "Local": "Local service", "Cloud": "Cloud service"}
# The 10 Demo Patients (demos/perfectum/services/app/seed.py). Password and code are fictional demo values.
PATIENTS = [("tmorgan", "Taylor Morgan"), ("jellis", "Jordan Ellis"), ("cnguyen", "Casey Nguyen"), ("rpatel", "Riley Patel"),
            ("mbrooks", "Morgan Brooks"), ("achen", "Avery Chen"), ("qramirez", "Quinn Ramirez"), ("dkowalski", "Drew Kowalski"),
            ("jokoro", "Jamie Okoro"), ("shart", "Skyler Hart")]
DEMO_PASSWORD, DEMO_CODE = "Demo2026!", "123456"
PERFECTO_APK = "perfectum-maichart.apk"  # the name of the release APK in the Perfecto repository


def bind(server_module, manifest: dict) -> None:
    global S, M
    S, M = server_module, manifest


def _on(n: str) -> bool:
    return S.read_props(S.STATE_DIR / f"{n}.env").get(M["env"]["stateKey"]) == "on"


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
    """The cloud service base URL (without the API path). Read on the server only."""
    return S.read_props(S.SECRETS_DIR / "secrets.properties").get("PERFECTUM_API_VS_URL", "").rstrip("/")


def secrets() -> list[str]:
    """Values that must never reach the page or a log: the URLs in the Demo App settings files."""
    out = [vs_url()]
    web, mob = app_dir("web"), app_dir("mobile")
    if web:
        out += list(S.read_props(web / ".env.local").values())
    if mob:
        out += [v for k, v in S.read_props(mob / "perfectum.properties").items() if k.endswith("_URL")]
    return [v for v in out if v and "://" in v]


# --- state ----------------------------------------------------------------------------------------

def _text(f: Path) -> str:
    try:
        return f.read_text().strip()
    except OSError:
        return ""


def _alive(pid: int) -> bool:
    if pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def _web_source(url: str, envs: list[dict]) -> dict:
    """Which data source the Web Demo App uses. The URL itself never leaves the server."""
    if not url:
        return {"source": "browser"}
    cloud = vs_url()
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


def _devices(adb: str) -> list[dict]:
    if not adb:
        return []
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
    return rows


def _apk(kind: str) -> dict | None:
    f = Path.home() / "Library/Caches/perfectum-maichart/build/app/outputs/apk" / kind / f"app-{kind}.apk"
    if not f.is_file():
        return None
    st = f.stat()
    return {"built": st.st_mtime, "mb": round(st.st_size / 1e6, 1)}


def perfecto_settings() -> dict:
    """Perfecto cloud, token and repository folder. The token and the folder never go to the page.
    Sources: the same files as mobile/scripts/perfecto-upload.sh (perfecto.properties, perfecto-api-key.json);
    PERFECTUM_PERFECTO_FOLDER in control.local.properties wins for the folder."""
    props = S.read_props(S.SECRETS_DIR / "perfecto.properties")
    token = os.environ.get("PERFECTO_SECURITY_TOKEN") or props.get("PERFECTO_SECURITY_TOKEN", "")
    if not token:
        try:
            token = json.loads((S.SECRETS_DIR / "perfecto-api-key.json").read_text()).get("key", "")
        except (OSError, ValueError, AttributeError):
            token = ""
    cloud = (os.environ.get("PERFECTO_CLOUD") or props.get("PERFECTO_CLOUD") or "demo").split(".")[0]
    folder = os.environ.get("PERFECTUM_PERFECTO_FOLDER") or _local().get("PERFECTUM_PERFECTO_FOLDER") or props.get("PERFECTO_REPO_FOLDER", "")
    return {"token": token, "cloud": cloud, "folder": folder.rstrip("/")}


def _apk_note() -> dict:
    try:
        return json.loads((S.STATE_DIR / "perfectum-apk.json").read_text())
    except (OSError, ValueError):
        return {}


def _save_apk_note(**kv) -> None:
    note = {**_apk_note(), **kv}
    S.STATE_DIR.mkdir(parents=True, exist_ok=True)
    (S.STATE_DIR / "perfectum-apk.json").write_text(json.dumps(note))


def upload_apk(job, apk: Path) -> bool:
    """Upload the release APK to the Perfecto repository (overwrites). Same call as perfecto-upload.sh."""
    import urllib.error
    import urllib.request
    import uuid
    ps = perfecto_settings()
    tenant = f"{ps['cloud']}-perfectomobile-com"
    req_part = json.dumps({"tenantId": tenant, "artifactLocator": f"{ps['folder']}/{PERFECTO_APK}", "artifactType": "ANDROID", "override": True})
    b = uuid.uuid4().hex
    body = (f"--{b}\r\nContent-Disposition: form-data; name=\"requestPart\"; filename=\"request.json\"\r\nContent-Type: application/json\r\n\r\n{req_part}\r\n"
            f"--{b}\r\nContent-Disposition: form-data; name=\"inputStream\"; filename=\"{PERFECTO_APK}\"\r\nContent-Type: application/octet-stream\r\n\r\n").encode() \
        + apk.read_bytes() + f"\r\n--{b}--\r\n".encode()
    req = urllib.request.Request(f"https://{ps['cloud']}.app.perfectomobile.com/repository/api/v1/artifacts", data=body, method="POST",
                                 headers={"Content-Type": f"multipart/form-data; boundary={b}", "Perfecto-Authorization": ps["token"], "Perfecto-TenantId": tenant})
    job.log(f"Uploading {apk.stat().st_size / 1e6:.1f} MB to the Perfecto repository of cloud {ps['cloud']} as {PERFECTO_APK} …")
    try:
        with urllib.request.urlopen(req, timeout=600) as r:
            job.log(f"HTTP {r.status}: uploaded. The earlier {PERFECTO_APK} in that folder is replaced.")
    except urllib.error.HTTPError as e:
        job.log(f"HTTP {e.code}: the upload failed. {e.read()[:300].decode(errors='replace')}")
        return False
    _save_apk_note(uploaded=time.time(), uploadedBuilt=apk.stat().st_mtime)
    return True


def state(envs: list[dict]) -> dict:
    web, mob = app_dir("web"), app_dir("mobile")
    w: dict = {"configured": bool(web)}
    if web:
        sd = web_state_dir(web)
        pid = int(_text(sd / "server.pid") or 0)
        tun = {}
        try:
            tun = json.loads((sd / "tunnel.json").read_text())
        except (OSError, ValueError):
            pass
        sup = int(_text(sd / "tunnel-supervisor.pid") or 0)
        open_ = _alive(sup) and bool(tun.get("url"))
        code = S.http_code(f"http://127.0.0.1:{WEB_PORT}/login", 2)
        w.update({
            "server": _alive(pid) or code == 200, "code": code,
            **_web_source(S.read_props(web / ".env.local").get("PERFECTUM_API_URL", ""), envs),
            "tunnel": {"open": open_, "url": tun.get("url", "") if open_ else "", "restarts": tun.get("restarts", 0),
                       "since": tun.get("since", ""), "starting": _alive(sup) and not tun.get("url")},
        })
    m: dict = {"configured": bool(mob)}
    if mob:
        props = S.read_props(mob / "perfectum.properties")
        cloud_set = bool(props.get("PERFECTUM_API_CLOUD_URL"))
        m.update({
            "source": props.get("PERFECTUM_DATA_SOURCE") or ("Cloud" if cloud_set else "Device"),
            "cloudSet": cloud_set, "release": _apk("release"), "debug": _apk("debug"),
            "devices": _devices(_adb(mob)), "adb": bool(_adb(mob)),
            "perfecto": bool(perfecto_settings()["token"] and perfecto_settings()["folder"]), "perfectoName": PERFECTO_APK,
            "apkNote": _apk_note(),
        })
    return {"web": w, "mobile": m, "cloud": bool(vs_url())}


# --- reset of Demo Patients through the API (works on perfectum-api and on the virtual service) -----------

def _post(url: str, body: dict | None = None, token: str = "") -> dict:
    import urllib.request
    req = urllib.request.Request(url, data=json.dumps(body or {}).encode(), method="POST",
                                 headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})})
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read() or b"{}")


def reset_patients(job, base: str, users: list[str]) -> bool:
    """Sign in as each Demo Patient and call its reset. Keeps the seed date. About 1 s per patient."""
    ok = True
    for u in users:
        try:
            ch = _post(f"{base}/session", {"username": u, "password": DEMO_PASSWORD})
            se = _post(f"{base}/session/verify", {"challengeId": ch["challengeId"], "code": DEMO_CODE})
            _post(f"{base}/patients/{se['patientId']}/reset", token=se["token"])
            job.log(f"{u} ({se['patientId']}): reset.")
        except Exception as e:  # one patient must not stop the others
            ok = False
            job.log(f"{u}: not reset · {e}")
    return ok


# --- catalog --------------------------------------------------------------------------------------

def catalog() -> dict:
    return {"webPort": WEB_PORT, "sources": SOURCES, "phoneSources": PHONE_SOURCES,
            "patients": [{"user": u, "name": n} for u, n in PATIENTS]}


# --- actions --------------------------------------------------------------------------------------

def _write_env_local(web: Path, url: str) -> None:
    """Set or remove PERFECTUM_API_URL in .env.local of the Web Demo App. Other lines stay."""
    f = web / ".env.local"
    lines = f.read_text().splitlines() if f.is_file() else []
    lines = [x for x in lines if not re.match(r"\s*PERFECTUM_API_URL\s*=", x)]
    if url:
        lines.append(f"PERFECTUM_API_URL={url}")
    f.write_text("\n".join(lines) + ("\n" if lines else ""))


def action(name: str, p: dict):
    BadRequest, start_job, run_cmd = S.BadRequest, S.start_job, S.run_cmd
    kind = {"demo": "perfectum"}

    # --- reset Demo Patients: one or all, in an environment or in the cloud service ---
    if name == "pf.reset.patients":
        who = str(p.get("patient", "all"))
        users = [u for u, _ in PATIENTS] if who == "all" else [who] if who in dict(PATIENTS) else []
        if not users:
            raise BadRequest("Unknown Demo Patient.")
        if p.get("target") == "cloud":
            if not vs_url():
                raise BadRequest("PERFECTUM_API_VS_URL is not in secrets.properties.")
            base, where, lock = vs_url() + API_PATH, "the cloud service", "vs:patient-api"
        else:
            n = S.need_env(p)
            if not _on(n):
                raise BadRequest(f"Perfectum is not on in {n}.")
            base, where, lock = f"http://localhost:{S.env_port(n)}{API_PATH}", n, f"pf:reset:{n}"
            kind["env"] = n
        label = f"Reset {'all 10 Demo Patients' if who == 'all' else who} in {where}"
        return start_job(name, label, {**kind, "type": "reset", "target": "cloud" if p.get("target") == "cloud" else "env"}, lock,
                         lambda j: reset_patients(j, base, users))

    # --- the Web Demo App ---
    if name.startswith("pf.web."):
        web = app_dir("web")
        if not web:
            raise BadRequest("The folder of the Web Demo App is not set. Add PERFECTUM_WEBAPP_DIR to control.local.properties.")
        kind["type"] = "web"
        op = name[len("pf.web."):]
        scripts = {"start": ("demo:start", "Start the Web Demo App (build, then serve on port 3100)", 600),
                   "stop": ("demo:stop", "Stop the Web Demo App", 120),
                   "tunnel": ("demo:tunnel", "Open the tunnel of the Web Demo App", 300),
                   "tunnel-stop": ("demo:tunnel:stop", "Close the tunnel of the Web Demo App", 120)}
        if op in scripts:
            script, label, t = scripts[op]
            return start_job(name, label, {**kind, "op": op}, "pf:web", lambda j: run_cmd(j, ["npm", "run", script], cwd=web, timeout=t))
        if op == "source":
            src = str(p.get("source", ""))
            if src not in SOURCES:
                raise BadRequest("Unknown data source.")
            if src == "local":
                n = S.need_env(p)
                if not _on(n):
                    raise BadRequest(f"Perfectum is not on in {n}.")
                url = f"http://localhost:{S.env_port(n)}{API_PATH}"
                label = f"Web Demo App data source: Local service ({n})"
            elif src == "cloud":
                if not vs_url():
                    raise BadRequest("PERFECTUM_API_VS_URL is not in secrets.properties.")
                url, label = vs_url() + API_PATH, "Web Demo App data source: Cloud service"
            else:
                url, label = "", "Web Demo App data source: This browser"
            restart = bool(p.get("restart"))

            def fn(j):
                _write_env_local(web, url)
                j.log(f"Wrote .env.local: data source {SOURCES[src]}.")
                if not restart:
                    j.log("The server is not running. The next start uses this source.")
                    return True
                j.log("The app reads the source at start-up: restarting the server. The tunnel stays open.")
                return run_cmd(j, ["npm", "run", "demo:start"], cwd=web, timeout=600)
            return start_job(name, label, {**kind, "op": "source"}, "pf:web", fn)
        raise BadRequest("Unknown action.")

    # --- the Android Demo App ---
    if name == "pf.mobile.upload":
        ps = perfecto_settings()
        if not ps["token"]:
            raise BadRequest("No Perfecto security token (perfecto.properties or perfecto-api-key.json).")
        if not ps["folder"].startswith(("PUBLIC:", "PRIVATE:")):
            raise BadRequest("Set PERFECTUM_PERFECTO_FOLDER in control.local.properties, or PERFECTO_REPO_FOLDER in perfecto.properties (PUBLIC:... or PRIVATE:...).")
        apk = Path.home() / "Library/Caches/perfectum-maichart/build/app/outputs/apk/release/app-release.apk"
        if not apk.is_file():
            raise BadRequest("No release APK. Build it for Perfecto first.")
        return start_job(name, f"Upload the Android Demo App to Perfecto as {PERFECTO_APK}", {**kind, "type": "mobile", "op": "upload"}, "pf:mobile",
                         lambda j: upload_apk(j, apk))
    if name.startswith("pf.mobile."):
        mob = app_dir("mobile")
        if not mob:
            raise BadRequest("The folder of the Android Demo App is not set. Add PERFECTUM_MOBILEAPP_DIR to control.local.properties.")
        kind["type"] = "mobile"
        op = name[len("pf.mobile."):]
        src = str(p.get("source", ""))
        if src not in PHONE_SOURCES:
            raise BadRequest("Unknown data source.")
        argv = ["./gradlew", "--console=plain", f"-PPERFECTUM_DATA_SOURCE={src}"]
        where = PHONE_SOURCES[src]
        if src == "Local":
            n = S.need_env(p)
            argv.append(f"-PPERFECTUM_API_LOCAL_URL=http://10.0.2.2:{S.env_port(n)}{API_PATH}")
            where += f" ({n})"
        if src == "Cloud" and not S.read_props(mob / "perfectum.properties").get("PERFECTUM_API_CLOUD_URL"):
            raise BadRequest("PERFECTUM_API_CLOUD_URL is not in perfectum.properties of the Android Demo App.")
        if op == "build":
            def build(j):
                ok = run_cmd(j, argv + [":app:assembleRelease"], cwd=mob, timeout=1200)
                if ok:
                    _save_apk_note(source=src, sourceName=where)
                return ok
            return start_job(name, f"Build the Android Demo App for Perfecto · {where}", {**kind, "op": op}, "pf:mobile", build)
        if op == "install":
            if not _devices(_adb(mob)):
                raise BadRequest("No emulator or device is connected (adb devices).")
            return start_job(name, f"Install the Android Demo App on the emulator · {where}", {**kind, "op": op}, "pf:mobile",
                             lambda j: run_cmd(j, argv + [":app:installDebug"], cwd=mob, timeout=1200))
        raise BadRequest("Unknown action.")
    raise BadRequest("Unknown action.")
