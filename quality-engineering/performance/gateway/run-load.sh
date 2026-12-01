#!/usr/bin/env bash
# Load test of the gateway with a fresh `fleet` data pack. Owner: Quality Engineering.
#
#   ./run-load.sh            # JMeter non-GUI, then scripts/check-thresholds.py
#   ./run-load.sh bzt        # Taurus (taurus-gateway.yaml, with thresholds.yml)
#
# Steps: make a fleet pack with one customer per thread, wait until READY, download
# export.csv to build/pack.csv, run the test, delete the pack (also on error or Ctrl-C).
#
# Environment (defaults in brackets):
#   GATEWAY_URL [http://localhost:8000]   TEST_DATA_KEY [dev-test-data-key]
#   USERS [5]  RAMPUP [30] s  DURATION [300] s (total, ramp-up included)
#   THINK_TIME_MS [5000]  COMMAND_EVERY [5]  SCENARIO [default]
#   PACK_TIMEOUT_S [300]  KEEP_PACK [0] (1 = do not delete the pack)
#   JMETER_HOME [$HOME/.blazemeter-environment-manager/environments/se-demo/jmeter/jmeter-5.6.3]
# The script never prints the test data key or the pack passwords.
set -euo pipefail
cd "$(dirname "$0")"

RUNNER="${1:-jmeter}"
GATEWAY_URL="${GATEWAY_URL:-http://localhost:8000}"
GATEWAY_URL="${GATEWAY_URL%/}"
TEST_DATA_KEY="${TEST_DATA_KEY:-dev-test-data-key}"
USERS="${USERS:-5}"
RAMPUP="${RAMPUP:-30}"
DURATION="${DURATION:-300}"
THINK_TIME_MS="${THINK_TIME_MS:-5000}"
COMMAND_EVERY="${COMMAND_EVERY:-5}"
SCENARIO="${SCENARIO:-default}"
PACK_TIMEOUT_S="${PACK_TIMEOUT_S:-300}"
KEEP_PACK="${KEEP_PACK:-0}"
JMETER_HOME="${JMETER_HOME:-$HOME/.blazemeter-environment-manager/environments/se-demo/jmeter/jmeter-5.6.3}"
export JMETER_HOME

case "$RUNNER" in jmeter|bzt) ;; *) echo "Usage: $0 [jmeter|bzt]" >&2; exit 2 ;; esac
if [[ "$RUNNER" == jmeter && ! -x "$JMETER_HOME/bin/jmeter" ]]; then
  echo "No JMeter at $JMETER_HOME/bin/jmeter. Set JMETER_HOME." >&2; exit 2
fi
if [[ "$RUNNER" == bzt ]] && ! command -v bzt >/dev/null; then
  echo "Taurus (bzt) is not installed." >&2; exit 2
fi

read -r PROTOCOL HOST PORT < <(python3 -c '
import sys, urllib.parse as u
p = u.urlsplit(sys.argv[1])
print(p.scheme, p.hostname, p.port or (443 if p.scheme == "https" else 80))' "$GATEWAY_URL")

STAMP="$(date +%Y%m%d-%H%M%S)"
RESULTS="results/$STAMP"
mkdir -p build "$RESULTS"
chmod 700 build
TDM="$GATEWAY_URL/qe/test-data/v1"
KEY_HEADER="build/.test-data-key-header"
( umask 077; printf 'X-Test-Data-Key: %s\n' "$TEST_DATA_KEY" > "$KEY_HEADER" )
PACK_ID=""

cleanup() {
  local rc=$?
  if [[ -n "$PACK_ID" && "$KEEP_PACK" != 1 ]]; then
    echo "Deleting pack $PACK_ID ..."
    code=$(curl -sS -o /dev/null -w '%{http_code}' -X DELETE -H @"$KEY_HEADER" "$TDM/packs/$PACK_ID" || true)
    echo "DELETE pack -> $code"
  elif [[ -n "$PACK_ID" ]]; then
    echo "KEEP_PACK=1: pack $PACK_ID stays until its TTL ends."
  fi
  rm -f "$KEY_HEADER"
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

json() { python3 -c 'import json,sys; d=json.load(sys.stdin); print(d.get(sys.argv[1]) or "")' "$1"; }

# 1. Make the pack. TTL: the run plus one hour, as a safety net if the teardown cannot run.
TTL=$(( (DURATION + 59) / 60 + 60 ))
BODY=$(printf '{"template":"fleet","customers":%d,"vehiclesPerCustomer":1,"tripsPerVehicle":1,"ttlMinutes":%d,"label":"perf gateway customer-journey %s"}' \
  "$USERS" "$TTL" "$STAMP")
echo "Making a fleet pack with $USERS customers through $GATEWAY_URL ..."
RESP=$(curl -sS -w '\n%{http_code}' -X POST -H @"$KEY_HEADER" -H 'Content-Type: application/json' \
  -H 'Accept: application/json' --data "$BODY" "$TDM/packs")
CODE="${RESP##*$'\n'}"
PACK_ID=$(printf '%s' "${RESP%$'\n'*}" | json packId 2>/dev/null || true)
if [[ "$CODE" != 201 && "$CODE" != 202 ]] || [[ -z "$PACK_ID" ]]; then
  echo "Cannot make the pack: HTTP $CODE" >&2; exit 1
fi
echo "Pack $PACK_ID: HTTP $CODE"

# 2. Wait until READY.
deadline=$(( $(date +%s) + PACK_TIMEOUT_S ))
while :; do
  STATUS=$(curl -sS -H @"$KEY_HEADER" -H 'Accept: application/json' "$TDM/packs/$PACK_ID" | json status || true)
  [[ "$STATUS" == READY ]] && break
  if [[ "$STATUS" == FAILED || "$STATUS" == EXPIRED || "$STATUS" == DELETED ]]; then
    echo "Pack $PACK_ID is $STATUS." >&2; exit 1
  fi
  if (( $(date +%s) > deadline )); then
    echo "Pack $PACK_ID is not READY after $PACK_TIMEOUT_S s (status ${STATUS:-?})." >&2; exit 1
  fi
  sleep 2
done
echo "Pack $PACK_ID is READY."

# 3. Download the CSV (one row per vehicle; the header is the first line).
CODE=$(curl -sS -o build/pack.csv -w '%{http_code}' -H @"$KEY_HEADER" -H 'Accept: text/csv' "$TDM/packs/$PACK_ID/export.csv")
chmod 600 build/pack.csv
if [[ "$CODE" != 200 ]]; then echo "export.csv -> HTTP $CODE" >&2; exit 1; fi
ROWS=$(( $(grep -c . build/pack.csv) - 1 ))
if (( ROWS < USERS )); then
  echo "The CSV has $ROWS rows for $USERS users. Threads with no row stop at start." >&2
fi
echo "build/pack.csv: $ROWS rows."

# 4. Run.
DATA_FILE="$PWD/build/pack.csv"
rc=0
if [[ "$RUNNER" == jmeter ]]; then
  "$JMETER_HOME/bin/jmeter" -n -t customer-journey.jmx \
    -Jgateway_protocol="$PROTOCOL" -Jgateway_host="$HOST" -Jgateway_port="$PORT" \
    -Jusers="$USERS" -Jrampup="$RAMPUP" -Jduration="$DURATION" \
    -Jthink_time_ms="$THINK_TIME_MS" -Jcommand_every="$COMMAND_EVERY" -Jscenario="$SCENARIO" \
    -Jdata_file="$DATA_FILE" \
    -l "$RESULTS/results.jtl" -j "$RESULTS/jmeter.log" -e -o "$RESULTS/report" || rc=$?
  if (( rc == 0 )); then python3 scripts/check-thresholds.py "$RESULTS/results.jtl" || rc=$?; fi
else
  HOLD=$(( DURATION > RAMPUP ? DURATION - RAMPUP : 1 ))
  bzt taurus-gateway.yaml \
    -o modules.jmeter.path="$JMETER_HOME/bin/jmeter" \
    -o settings.artifacts-dir="$PWD/$RESULTS/bzt" \
    -o execution.0.concurrency="$USERS" -o execution.0.ramp-up="${RAMPUP}s" -o execution.0.hold-for="${HOLD}s" \
    -o scenarios.customer-journey.properties.gateway_protocol="$PROTOCOL" \
    -o scenarios.customer-journey.properties.gateway_host="$HOST" \
    -o scenarios.customer-journey.properties.gateway_port="$PORT" \
    -o scenarios.customer-journey.properties.think_time_ms="$THINK_TIME_MS" \
    -o scenarios.customer-journey.properties.command_every="$COMMAND_EVERY" \
    -o scenarios.customer-journey.properties.scenario="$SCENARIO" \
    -o scenarios.customer-journey.properties.data_file="$DATA_FILE" || rc=$?
fi
echo "Results: $RESULTS (exit $rc)"
exit "$rc"
