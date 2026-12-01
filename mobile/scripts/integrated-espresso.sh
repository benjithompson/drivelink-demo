#!/usr/bin/env bash
# Runs the DriveLink Espresso integrated test (com.drivelink.demo.integrated.IntegratedJourneyTest)
# against the gateway of a running environment, with a fresh data pack.
#
# Steps: make an ev-owner data pack (test-data-service), run the test on a local emulator or on
# Perfecto devices, delete the pack (always, also after a failure or Ctrl+C).
#
# Usage: mobile/scripts/integrated-espresso.sh [-t local|perfecto] [-d single|pr|matrix] [-n] [-k]
#   -t TARGET  local (default): the connected emulator or device, through Gradle connectedDebugAndroidTest
#              perfecto: Perfecto devices, through the Perfecto Gradle plugin (as perfecto-espresso.sh)
#   -d SET     Perfecto device set: mobile/tests/perfecto/espresso/config-SET.json (default: single)
#   -n         no build: use the APKs that exist in app/build/outputs/apk/
#   -k         check only: show the settings (no secret values) and stop before the pack is made
#
# Settings (environment first, then the gitignored files in the repo root; values are never printed):
#   GATEWAY_URL               env, or GATEWAY_BASE_URL in secrets.properties. The gateway as this
#                             machine reaches it, for example http://localhost:8000 (no /v1).
#   DEVICE_GATEWAY_URL        env: the gateway as the device reaches it. Default for -t local: GATEWAY_URL
#                             with localhost or 127.0.0.1 replaced by 10.0.2.2 (the emulator host alias).
#                             Default for -t perfecto: GATEWAY_URL (it must be a public https URL).
#   TEST_DATA_URL             env; default <GATEWAY_URL>/qe/test-data
#   TEST_DATA_KEY             env, or TEST_DATA_KEY in secrets.properties: the X-Test-Data-Key header
#   PERFECTO_SECURITY_TOKEN   -t perfecto only: env, perfecto.properties or perfecto-api-key.json
#   PERFECTO_CLOUD            -t perfecto only: env or perfecto.properties; default "demo"
#
# Exit code: 0 = the test passed, non-zero = a failure. The pack teardown runs in both cases.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(git -C "$HERE" rev-parse --show-toplevel)"
ANDROID="$ROOT/mobile/android"
PERFECTO="$ROOT/mobile/tests/perfecto"
TEST_CLASS="com.drivelink.demo.integrated.IntegratedJourneyTest"
TARGET="local"
SET="single"
BUILD=1
CHECK=0

usage() { sed -n '2,/^set -euo/{/^set -euo/d;s/^# \{0,1\}//;p;}' "$0"; exit "${1:-2}"; }

while getopts "t:d:nkh" opt; do
  case "$opt" in
    t) TARGET="$OPTARG" ;;
    d) SET="$OPTARG" ;;
    n) BUILD=0 ;;
    k) CHECK=1 ;;
    h) usage 0 ;;
    *) usage 2 ;;
  esac
done
[[ "$TARGET" == local || "$TARGET" == perfecto ]] || { echo "Unknown target '$TARGET' (local or perfecto)." >&2; exit 2; }

# Reads KEY from a properties file without printing it.
prop() { [[ -f "$2" ]] && sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*//p" "$2" | tail -1 || true; }
jkey() { [[ -f "$1" ]] && python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("key", ""))' "$1" || true; }

GATEWAY="${GATEWAY_URL:-$(prop GATEWAY_BASE_URL "$ROOT/secrets.properties")}"
GATEWAY="${GATEWAY%/}"
TDS="${TEST_DATA_URL:-${GATEWAY:+$GATEWAY/qe/test-data}}"
TDS="${TDS%/}"
TDS_KEY="${TEST_DATA_KEY:-$(prop TEST_DATA_KEY "$ROOT/secrets.properties")}"
if [[ -n "${DEVICE_GATEWAY_URL:-}" ]]; then
  DEVICE_GATEWAY="${DEVICE_GATEWAY_URL%/}"
elif [[ "$TARGET" == local ]]; then
  DEVICE_GATEWAY="$(sed -E 's#^(https?://)(localhost|127\.0\.0\.1)([:/]|$)#\110.0.2.2\3#' <<<"$GATEWAY")"
else
  DEVICE_GATEWAY="$GATEWAY"
fi

echo "Target: $TARGET$([[ "$TARGET" == perfecto ]] && echo " (device set $SET)")"
echo "Gateway URL: $([[ -n "$GATEWAY" ]] && echo set || echo MISSING)"
echo "Device gateway URL: $([[ -n "$DEVICE_GATEWAY" ]] && echo set || echo MISSING)"
echo "Test data key: $([[ -n "$TDS_KEY" ]] && echo set || echo MISSING)"

missing=0
[[ -n "$GATEWAY" ]] || { echo "Set GATEWAY_URL, or GATEWAY_BASE_URL in secrets.properties." >&2; missing=1; }
[[ -n "$TDS_KEY" ]] || { echo "Set TEST_DATA_KEY, in the environment or in secrets.properties." >&2; missing=1; }
if [[ "$TARGET" == perfecto ]]; then
  CONFIG="$PERFECTO/espresso/config-$SET.json"
  [[ -f "$CONFIG" ]] || { echo "No device set '$SET' ($CONFIG)." >&2; exit 2; }
  TOKEN="${PERFECTO_SECURITY_TOKEN:-$(prop PERFECTO_SECURITY_TOKEN "$ROOT/perfecto.properties")}"
  TOKEN="${TOKEN:-$(jkey "$ROOT/perfecto-api-key.json")}"
  CLOUD="${PERFECTO_CLOUD:-$(prop PERFECTO_CLOUD "$ROOT/perfecto.properties")}"
  CLOUD="${CLOUD:-demo}"
  [[ "$CLOUD" == *.* ]] || CLOUD="$CLOUD.perfectomobile.com"
  echo "Cloud: $CLOUD"
  echo "Security token: $([[ -n "$TOKEN" ]] && echo set || echo MISSING)"
  [[ -n "$TOKEN" ]] || { echo "Set PERFECTO_SECURITY_TOKEN (environment, perfecto.properties or perfecto-api-key.json)." >&2; missing=1; }
  [[ "$DEVICE_GATEWAY" == https://* ]] || { echo "Perfecto devices need a public https gateway URL (DEVICE_GATEWAY_URL or GATEWAY_URL)." >&2; missing=1; }
fi
[[ "$missing" == 0 ]] || exit 2
[[ "$CHECK" == 0 ]] || { echo "Check only: stop before the data pack is made."; exit 0; }

APK="$ANDROID/app/build/outputs/apk/debug/app-debug.apk"
TEST_APK="$ANDROID/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk"
if [[ "$BUILD" == 1 && "$TARGET" == perfecto ]]; then
  (cd "$ANDROID" && ./gradlew -q :app:assembleDebug :app:assembleDebugAndroidTest)
fi

# --- Data pack -----------------------------------------------------------------------------------
WORK="$(mktemp -d)"
PACK_ID=""
teardown() {
  local code=$?
  if [[ -n "$PACK_ID" ]]; then
    echo "Teardown: delete data pack $PACK_ID"
    curl -sS -o /dev/null -w "DELETE pack: HTTP %{http_code}\n" -X DELETE \
      -H "X-Test-Data-Key: $TDS_KEY" "$TDS/v1/packs/$PACK_ID" || echo "Teardown failed. The pack expires after its TTL." >&2
  fi
  rm -rf "$WORK"
  exit "$code"
}
trap teardown EXIT
trap 'exit 130' INT TERM

LABEL="mobile-espresso-integrated/${GITHUB_RUN_NUMBER:-local}"
BODY="$(python3 -c 'import json,sys; print(json.dumps({"template":"ev-owner","customers":1,"vehiclesPerCustomer":1,"tripsPerVehicle":5,"ttlMinutes":60,"label":sys.argv[1]}))' "$LABEL")"
echo "Create data pack (template ev-owner) ..."
STATUS="$(curl -sS -o "$WORK/pack.json" -w "%{http_code}" -X POST \
  -H "Content-Type: application/json" -H "X-Test-Data-Key: $TDS_KEY" \
  --data "$BODY" "$TDS/v1/packs?wait=true")"
PACK_ID="$(python3 -c 'import json,sys
try: print(json.load(open(sys.argv[1])).get("packId", ""))
except Exception: print("")' "$WORK/pack.json")"
if [[ "$STATUS" != 201 ]]; then
  echo "Data pack not ready: HTTP $STATUS $(head -c 500 "$WORK/pack.json")" >&2
  exit 1
fi
echo "Data pack $PACK_ID is READY."

# The export has a fixed shape (ARCHITECTURE.md section 6): email,password,pin,userId,vin,powertrain,nickname,crmContactId,packId
curl -sS -f -o "$WORK/pack.csv" -H "X-Test-Data-Key: $TDS_KEY" "$TDS/v1/packs/$PACK_ID/export.csv"
python3 - "$WORK/pack.csv" "$WORK/pack.env" <<'PY'
import csv, shlex, sys
from urllib.parse import quote
cols = ["email", "password", "pin", "userId", "vin", "powertrain", "nickname", "crmContactId", "packId"]
rows = list(csv.reader(open(sys.argv[1], newline="")))
if rows and rows[0] and rows[0][0].strip().lower() == "email":
    cols = [c.strip() for c in rows[0]]
    rows = rows[1:]
rows = [dict(zip(cols, r)) for r in rows if r]
ev = next((r for r in rows if r.get("powertrain", "EV") == "EV"), None)
if ev is None:
    sys.exit("The export has no EV row.")
with open(sys.argv[2], "w") as out:
    for key in ("email", "password", "pin", "vin", "nickname"):
        out.write(f"PACK_{key.upper()}={shlex.quote(ev[key])}\n")
        # Instrumentation arguments are not quoted on the way to `am instrument`, and the Perfecto
        # plugin splits on ";" and "=". So the test gets each value percent-encoded and decodes it.
        out.write(f"ARG_{key.upper()}={shlex.quote(quote(ev[key], safe=''))}\n")
PY
# shellcheck disable=SC1091
source "$WORK/pack.env"
echo "Pack car: VIN $PACK_VIN, nickname \"$PACK_NICKNAME\"."

# --- Run -----------------------------------------------------------------------------------------
mask() {
  PW="$PACK_PASSWORD" PWE="$ARG_PASSWORD" KEY="$TDS_KEY" TOKEN="${TOKEN:-}" python3 -u -c '
import os, sys
pairs = [(os.environ[k], "<" + k + ">") for k in ("TOKEN", "PW", "PWE", "KEY") if len(os.environ[k]) >= 6]
for line in sys.stdin:
    for secret, label in pairs:
        line = line.replace(secret, label)
    sys.stdout.write(line)
'
}

if [[ "$TARGET" == local ]]; then
  # The Gradle arguments are visible in the process list of this machine. The pack is test data and expires.
  RESULTS="$ANDROID/app/build/outputs/androidTest-results/connected"
  rm -rf "$RESULTS"
  (cd "$ANDROID" && ./gradlew --console=plain :app:connectedDebugAndroidTest \
    "-Pandroid.testInstrumentationRunnerArguments.class=$TEST_CLASS" \
    "-Pandroid.testInstrumentationRunnerArguments.baseUrl=$DEVICE_GATEWAY" \
    "-Pandroid.testInstrumentationRunnerArguments.email=$ARG_EMAIL" \
    "-Pandroid.testInstrumentationRunnerArguments.password=$ARG_PASSWORD" \
    "-Pandroid.testInstrumentationRunnerArguments.pin=$ARG_PIN" \
    "-Pandroid.testInstrumentationRunnerArguments.vin=$ARG_VIN" \
    "-Pandroid.testInstrumentationRunnerArguments.nickname=$ARG_NICKNAME") 2>&1 | mask
  # Gradle can pass when the instrumentation did not start. Require one passed test in the JUnit XML.
  python3 - "$RESULTS" <<'PY'
import glob, sys, xml.etree.ElementTree as ET
cases = [c for f in glob.glob(sys.argv[1] + "/**/TEST-*.xml", recursive=True) for c in ET.parse(f).getroot().iter("testcase")]
bad = [c.get("name") for c in cases if len(c)]
if not cases or bad:
    sys.exit(f"Integrated test did not pass: {len(cases)} test(s) ran, not passed: {bad}")
print(f"Integrated test passed ({len(cases)} test).")
PY
  exit 0
fi

[[ -f "$APK" && -f "$TEST_APK" ]] || { echo "APKs not found. Run without -n." >&2; exit 2; }
# Same device set, other job name and tags, so the report shows the integrated runs apart from the core suite.
python3 - "$CONFIG" "$WORK/config.json" <<'PY'
import json, sys
c = json.load(open(sys.argv[1]))
c["jobName"] = "drivelink-espresso-integrated"
c["tags"] = ["drivelink", "espresso", "integrated", "gateway"]
json.dump(c, open(sys.argv[2], "w"), indent=2)
PY

export ORG_GRADLE_PROJECT_cloudURL="$CLOUD"
export ORG_GRADLE_PROJECT_securityToken="$TOKEN"
export ORG_GRADLE_PROJECT_apkPath="$APK"
export ORG_GRADLE_PROJECT_testApkPath="$TEST_APK"
export ORG_GRADLE_PROJECT_instrumentationArgs="class=$TEST_CLASS;baseUrl=$DEVICE_GATEWAY;email=$ARG_EMAIL;password=$ARG_PASSWORD;pin=$ARG_PIN;vin=$ARG_VIN;nickname=$ARG_NICKNAME"
export ORG_GRADLE_PROJECT_jobNumber="${GITHUB_RUN_NUMBER:-0}"
export ORG_GRADLE_PROJECT_branch="${GITHUB_REF_NAME:-$(git -C "$ROOT" branch --show-current)}"

cd "$PERFECTO/espresso"
"$ANDROID/gradlew" --console=plain -p . perfecto-android-inst -PconfigFileLocation="$WORK/config.json" 2>&1 | mask
exit "${PIPESTATUS[0]}"
