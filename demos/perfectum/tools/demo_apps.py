#!/usr/bin/env python3
"""demo_apps: the commands of the Perfectum demo that act on the Demo Apps and the Demo Patients.

Owner: the Perfectum demo. Standard library only. Demo Control runs them through the "commands" of ../demo.json, and
so does the CLI, the same way:

    platform/bin/env run perfectum                       # list the commands
    platform/bin/env run perfectum reset-patients --target env --patient all --name drivelink
    platform/bin/env run perfectum web-source --source cloud --restart yes
    platform/bin/env run perfectum mobile-build --source Cloud

The manifest gives each command its values in environment variables (the folders of the Demo Apps, the URL of the
Patient API in an environment and of the cloud service). No value is printed: they can be private endpoints.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
MANIFEST = json.loads((HERE.parent / "demo.json").read_text())
DEMO_PASSWORD, DEMO_CODE = "Demo2026!", "123456"  # fictional demo values of every Demo Patient
APK_ROOT = Path.home() / "Library/Caches/perfectum-maichart/build/app/outputs/apk"  # the build folder of the Android Demo App
APK_NOTE = APK_ROOT.parent.parent.parent.parent / "perfectum-apk.json"  # what was built and uploaded, for Demo Control
PERFECTO_APK = "perfectum-maichart.apk"  # the name of the release APK in the Perfecto repository
SOURCES = {"browser": "This browser", "local": "Local service", "cloud": "Cloud service"}
PHONE_SOURCES = {"Device": "This phone", "Local": "Local service", "Cloud": "Cloud service"}


def say(t: str) -> None:
    print(t, flush=True)


def fail(t: str) -> None:
    print(f"error: {t}", file=sys.stderr, flush=True)
    sys.exit(1)


def need_env_var(key: str, why: str) -> str:
    v = os.environ.get(key, "")
    if not v:
        fail(why)
    return v


def patients() -> list[str]:
    return [user for _, user in MANIFEST["accounts"]["rows"]]


def apk(kind: str) -> Path:
    return APK_ROOT / kind / f"app-{kind}.apk"


def read_note() -> dict:
    try:
        return json.loads(APK_NOTE.read_text())
    except (OSError, ValueError):
        return {}


def save_note(**kv) -> None:
    APK_NOTE.parent.mkdir(parents=True, exist_ok=True)
    APK_NOTE.write_text(json.dumps({**read_note(), **kv}))


def read_props(path: Path) -> dict:
    out = {}
    try:
        for line in path.read_text().splitlines():
            line = line.strip()
            if line and line[0] not in "#!" and "=" in line:
                k, v = line.split("=", 1)
                out[k.strip()] = v.strip().strip("\"'")
    except OSError:
        pass
    return out


def perfecto_settings(secrets_dir: Path) -> dict:
    """Perfecto cloud, token and repository folder: the same files as perfecto-upload.sh of the Android Demo App.
    PERFECTUM_PERFECTO_FOLDER wins for the folder."""
    props = read_props(secrets_dir / "perfecto.properties")
    token = os.environ.get("PERFECTO_SECURITY_TOKEN") or props.get("PERFECTO_SECURITY_TOKEN", "")
    if not token:
        try:
            token = json.loads((secrets_dir / "perfecto-api-key.json").read_text()).get("key", "")
        except (OSError, ValueError, AttributeError):
            token = ""
    cloud = (os.environ.get("PERFECTO_CLOUD") or props.get("PERFECTO_CLOUD") or "demo").split(".")[0]
    folder = os.environ.get("PERFECTUM_PERFECTO_FOLDER") or props.get("PERFECTO_REPO_FOLDER", "")
    return {"token": token, "cloud": cloud, "folder": folder.rstrip("/")}


# --- reset of Demo Patients through the API (perfectum-api in an environment, or the cloud service) -----------

def _post(url: str, body: dict | None = None, token: str = "") -> dict:
    req = urllib.request.Request(url, data=json.dumps(body or {}).encode(), method="POST",
                                 headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {})})
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read() or b"{}")


def cmd_reset_patients(a) -> None:
    base = os.environ.get("PERFECTUM_LOCAL_URL" if a.target == "env" else "PERFECTUM_CLOUD_URL", "")
    if not base:
        fail("Add --name NAME: the environment of the Patient API." if a.target == "env"
             else "The endpoint of perfectum-patient-api is not in the secrets file.")
    users = patients() if a.patient == "all" else [a.patient]
    if a.patient != "all" and a.patient not in patients():
        fail(f"Unknown Demo Patient '{a.patient}'.")
    ok = True
    for u in users:
        try:
            ch = _post(f"{base}/session", {"username": u, "password": DEMO_PASSWORD})
            se = _post(f"{base}/session/verify", {"challengeId": ch["challengeId"], "code": DEMO_CODE})
            _post(f"{base}/patients/{se['patientId']}/reset", token=se["token"])
            say(f"{u} ({se['patientId']}): reset.")
        except Exception as e:  # one patient must not stop the others
            ok = False
            say(f"{u}: not reset · {type(e).__name__} {getattr(e, 'code', '')}".rstrip())
    sys.exit(0 if ok else 1)


# --- the Web Demo App -------------------------------------------------------------------------------

def cmd_web_source(a) -> None:
    web = Path(need_env_var("PERFECTUM_WEBAPP_DIR", "Set PERFECTUM_WEBAPP_DIR in control.local.properties of demo-control."))
    url = {"browser": "", "local": os.environ.get("PERFECTUM_LOCAL_URL", ""), "cloud": os.environ.get("PERFECTUM_CLOUD_URL", "")}[a.source]
    if a.source != "browser" and not url:
        fail("Add --name NAME: the environment of the Patient API." if a.source == "local"
             else "The endpoint of perfectum-patient-api is not in the secrets file.")
    f = web / ".env.local"
    lines = [x for x in (f.read_text().splitlines() if f.is_file() else []) if not re.match(r"\s*PERFECTUM_API_URL\s*=", x)]
    if url:
        lines.append(f"PERFECTUM_API_URL={url}")
    f.write_text("\n".join(lines) + ("\n" if lines else ""))
    say(f"Wrote .env.local: data source {SOURCES[a.source]}.")
    if a.restart != "yes":
        say("The next start of the Web Demo App uses this source.")
        return
    say("The app reads the source at start-up: restarting the server. The tunnel stays open.")
    sys.exit(subprocess.run(["npm", "run", "demo:start"], cwd=web).returncode)


# --- the Android Demo App ---------------------------------------------------------------------------

def cmd_mobile(a) -> None:
    mob = Path(need_env_var("PERFECTUM_MOBILEAPP_DIR", "Set PERFECTUM_MOBILEAPP_DIR in control.local.properties of demo-control."))
    argv = ["./gradlew", "--console=plain", f"-PPERFECTUM_DATA_SOURCE={a.source}"]
    where = PHONE_SOURCES[a.source]
    if a.source == "Local":
        port = os.environ.get("PERFECTUM_LOCAL_PORT", "")
        if not port:
            fail("Add --name NAME: the environment of the Patient API.")
        argv.append(f"-PPERFECTUM_API_LOCAL_URL=http://10.0.2.2:{port}/perfectum/api/v1")
        where += f" (port {port})"
    if a.source == "Cloud" and not read_props(mob / "perfectum.properties").get("PERFECTUM_API_CLOUD_URL"):
        fail("PERFECTUM_API_CLOUD_URL is not in perfectum.properties of the Android Demo App.")
    task = ":app:assembleRelease" if a.cmd == "mobile-build" else ":app:installDebug"
    say(f"$ {' '.join(argv[:3])} {task}")
    code = subprocess.run(argv + [task], cwd=mob).returncode
    if code == 0 and a.cmd == "mobile-build":
        save_note(source=a.source, sourceName=where)
    sys.exit(code)


def cmd_upload(a) -> None:
    ps = perfecto_settings(Path(need_env_var("SECRETS_DIR", "SECRETS_DIR is not set.")))
    if not ps["token"]:
        fail("No Perfecto security token (perfecto.properties or perfecto-api-key.json).")
    if not ps["folder"].startswith(("PUBLIC:", "PRIVATE:")):
        fail("Set PERFECTUM_PERFECTO_FOLDER in control.local.properties, or PERFECTO_REPO_FOLDER in perfecto.properties (PUBLIC:... or PRIVATE:...).")
    f = apk("release")
    if not f.is_file():
        fail("No release APK. Build it for Perfecto first: platform/bin/env run perfectum mobile-build --source Cloud")
    tenant = f"{ps['cloud']}-perfectomobile-com"
    req_part = json.dumps({"tenantId": tenant, "artifactLocator": f"{ps['folder']}/{PERFECTO_APK}", "artifactType": "ANDROID", "override": True})
    b = uuid.uuid4().hex
    body = (f"--{b}\r\nContent-Disposition: form-data; name=\"requestPart\"; filename=\"request.json\"\r\nContent-Type: application/json\r\n\r\n{req_part}\r\n"
            f"--{b}\r\nContent-Disposition: form-data; name=\"inputStream\"; filename=\"{PERFECTO_APK}\"\r\nContent-Type: application/octet-stream\r\n\r\n").encode() \
        + f.read_bytes() + f"\r\n--{b}--\r\n".encode()
    req = urllib.request.Request(f"https://{ps['cloud']}.app.perfectomobile.com/repository/api/v1/artifacts", data=body, method="POST",
                                 headers={"Content-Type": f"multipart/form-data; boundary={b}", "Perfecto-Authorization": ps["token"], "Perfecto-TenantId": tenant})
    say(f"Uploading {f.stat().st_size / 1e6:.1f} MB to the Perfecto repository of cloud {ps['cloud']} as {PERFECTO_APK} …")
    try:
        with urllib.request.urlopen(req, timeout=600) as r:
            say(f"HTTP {r.status}: uploaded. The earlier {PERFECTO_APK} in that folder is replaced.")
    except urllib.error.HTTPError as e:
        fail(f"HTTP {e.code}: the upload failed. {e.read()[:300].decode(errors='replace')}")
    save_note(uploaded=time.time(), uploadedBuilt=f.stat().st_mtime)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("reset-patients", help="Reset Demo Patients to the seed data (keeps the seed date).")
    r.add_argument("--target", choices=["env", "cloud"], required=True)
    r.add_argument("--patient", default="all")
    r.set_defaults(fn=cmd_reset_patients)
    w = sub.add_parser("web-source", help="Set the data source of the Web Demo App.")
    w.add_argument("--source", choices=list(SOURCES), required=True)
    w.add_argument("--restart", choices=["no", "yes"], default="no")
    w.set_defaults(fn=cmd_web_source)
    for name in ("mobile-build", "mobile-install"):
        m = sub.add_parser(name, help="Build the release APK for Perfecto." if name == "mobile-build" else "Install the debug app on the emulator.")
        m.add_argument("--source", choices=list(PHONE_SOURCES), required=True)
        m.set_defaults(fn=cmd_mobile)
    u = sub.add_parser("upload", help=f"Upload the release APK to the Perfecto repository as {PERFECTO_APK} (overwrites).")
    u.set_defaults(fn=cmd_upload)
    a = ap.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
