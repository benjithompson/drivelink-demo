#!/usr/bin/env bash
# LEGACY: the bash version of platform/bin/env before the manifest engine (env.py), 2026-11-30.
# Kept for one release to compare or roll back. Delete it after that. It still has the demo flags hard-coded.
# Owner: Platform Engineering.
# env: start, stop, check and expose DriveLink environments (Docker Compose).
# Works with bash 3.2 (macOS) and Linux bash. Run "platform/bin/env help" for the commands.
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
PLATFORM_DIR=$(dirname "$SCRIPT_DIR")
REPO_ROOT=$(dirname "$PLATFORM_DIR")
ENV_DIR="$PLATFORM_DIR/environments"
STATE_DIR="$ENV_DIR/.state"
SECRETS_FILE="${DRIVELINK_SECRETS_FILE:-$REPO_ROOT/secrets.properties}"
WAIT_TIMEOUT="${ENV_WAIT_TIMEOUT:-600}"          # seconds for all containers to become healthy
BASELINE_TIMEOUT="${ENV_BASELINE_TIMEOUT:-240}"  # seconds for the baseline pack to become READY
GROUPS_KNOWN="auth vehicles charging aftersales alerts"
DRY_RUN=0

# --- output -------------------------------------------------------------------------------------

if [ -t 1 ]; then BOLD=$'\033[1m'; DIM=$'\033[2m'; RED=$'\033[31m'; GREEN=$'\033[32m'; RESET=$'\033[0m'
else BOLD=""; DIM=""; RED=""; GREEN=""; RESET=""; fi

say()  { printf '%s\n' "$*"; }
info() { printf '%s==>%s %s\n' "$BOLD" "$RESET" "$*"; }
warn() { printf '%swarning:%s %s\n' "$RED" "$RESET" "$*" >&2; }
die()  { printf '%serror:%s %s\n' "$RED" "$RESET" "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
Usage: platform/bin/env <command> [options]

Commands:
  up      [--name NAME] [--port N] [--upstreams local|virtual] [--gateway services|virtual]
          [--virtual-groups a,b] [--care-api services|virtual] [--debug|--no-debug]
          [--dev-secrets|--random-secrets] [--force]
          [--battery-insights local|virtual]
          [--arcwell on|off] [--arcwell-partners local|virtual] [--arcwell-portal-api services|virtual]
          [--arcwell-clinical-review local|virtual]
          [--perfectum on|off] [--perfectum-api services|virtual]
          Build and start the environment, wait until all containers are healthy and the
          baseline pack is READY, then print a summary. --debug adds compose.debug.yml.
          The first "up" of a name makes random JWT_SECRET, COOKIE_SECRET and TEST_DATA_KEY.
          --dev-secrets uses the values of .env.example instead. --random-secrets makes new
          random values. --force replaces containers of the same project that "env up" did not start.
          --arcwell on adds the second demo, Arcwell Health (compose.arcwell.yml), on the gateway, Postgres
          and Kafka of this environment. --arcwell-partners virtual sends its partner calls (health plans,
          NPI registry, clearinghouse, bank) to BlazeMeter virtual services; --arcwell-portal-api virtual
          sends /arcwell/api to the virtual service arcwell-portal-api. The URLs come from secrets.properties.
          --battery-insights and --arcwell-clinical-review choose the stand-in of a service that is not built
          yet: local (the simulator container) or virtual (its BlazeMeter virtual service). The default is
          the value of --upstreams (--arcwell-partners) at the first "up".
          --perfectum on adds the third demo, Perfectum (compose.perfectum.yml): the Patient API of the
          Perfectum web and Android Demo Apps, on the gateway and Postgres of this environment.
          --perfectum-api virtual sends /perfectum/api to the stateful virtual service perfectum-patient-api
          (PERFECTUM_API_VS_URL in secrets.properties).
  down    [--name NAME] [--volumes]       Stop the environment. --volumes also deletes its data.
  reset   [--name NAME] [up options]      down --volumes, then up.
  status  [--name NAME]                   Containers, health, gateway checks and mode.
  logs    [--name NAME] [--no-follow] [--tail N] [service]
  pack    <template> [--name NAME] [--customers N] [--vehicles N] [--trips N] [--ttl MIN] [--label TEXT]
          Make a data pack through the gateway and print its manifest.
  key     [--name NAME]                   Print the TEST_DATA_KEY of the environment (the only
                                          command that prints a secret).
  expose  [--name NAME] [--apply] [--stop] [--allow-dev-secrets]
          Open a public HTTPS URL to the gateway (cloudflared quick tunnel). It refuses an
          environment with dev secrets, unless --allow-dev-secrets.
          --apply also sets GATEWAY_PUBLIC_URL to that URL in care-bff and test-data-service.
  isolate <part> [--name NAME] [--port N]
          Start one part alone. Each HTTP API that it calls is a BlazeMeter virtual service
          (the URLs come from secrets.properties; see quality-engineering/virtual-services/internal).
            care-bff         care-bff only. Port N (default 18090) -> care-bff: /care/api and the
                             classic Care Console at /care/.
            vehicle-service  vehicle-service with its Postgres, Redis and Kafka. Port N -> vehicle-service.
            care-console     the gateway and Care Console 2.0. /care -> drivelink-care-api.
                             Port N -> the gateway: /care/next/.
            no-gateway       no gateway at all: Care Console 2.0 only; the browser calls drivelink-care-api
                             directly (token sign-in). Port N (default 18093). The app uses drivelink-proto directly.
          Default name: iso-<part>. Dev secrets: the identity virtual service signs its tokens
          with the dev JWT secret. Stop it with: platform/bin/env down --name iso-<part>
  list                                    The environments that have a state file.
  help

Global options:
  --dry-run    Print the docker and cloudflared commands. Do not run them.

Names: --name, else $ENV_NAME, else "drivelink". The name is the Compose project name.
Groups for --virtual-groups: auth, vehicles, charging, aftersales, alerts.
An option that you leave out keeps the value of the last "up" of the same environment.
EOF
}

# --- small helpers ------------------------------------------------------------------------------

trim() { local v="$1"; v="${v#"${v%%[![:space:]]*}"}"; v="${v%"${v##*[![:space:]]}"}"; printf '%s' "$v"; }

# prop_get FILE KEY -> prints the value of KEY in a KEY=VALUE file. Returns 1 if absent.
prop_get() {
  local file="$1" key="$2" line k v
  [ -f "$file" ] || return 1
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    case "$line" in ''|'#'*|'!'*) continue ;; esac
    case "$line" in *=*) ;; *) continue ;; esac
    k=$(trim "${line%%=*}")
    if [ "$k" = "$key" ]; then
      v=$(trim "${line#*=}")
      case "$v" in \"*\") v="${v#\"}"; v="${v%\"}" ;; \'*\') v="${v#\'}"; v="${v%\'}" ;; esac
      printf '%s' "$v"
      return 0
    fi
  done < "$file"
  return 1
}

# setting_base KEY DEFAULT -> the base env file, then DEFAULT (never the state file).
setting_base() {
  local v
  if v=$(prop_get "$(base_env_file)" "$1") && [ -n "$v" ]; then printf '%s' "$v"; return; fi
  printf '%s' "$2"
}

base_env_file() {
  if [ -f "$ENV_DIR/.env" ]; then printf '%s' "$ENV_DIR/.env"; else printf '%s' "$ENV_DIR/.env.example"; fi
}

# setting KEY DEFAULT -> state file of this environment, then the base env file, then DEFAULT.
setting() {
  local v
  if v=$(prop_get "$STATE_FILE" "$1") && [ -n "$v" ]; then printf '%s' "$v"; return; fi
  if v=$(prop_get "$(base_env_file)" "$1") && [ -n "$v" ]; then printf '%s' "$v"; return; fi
  printf '%s' "$2"
}

# The key that the containers have: the state file wins, because compose() exports it.
test_data_key() {
  local v
  if v=$(prop_get "$STATE_FILE" TEST_DATA_KEY) && [ -n "$v" ]; then printf '%s' "$v"; return; fi
  if [ -n "${TEST_DATA_KEY:-}" ]; then printf '%s' "$TEST_DATA_KEY"; return; fi
  setting TEST_DATA_KEY dev-test-data-key
}

# secrets_mode -> "random" or "dev". A state file of an older "env up" has no SECRETS key: it used dev values.
secrets_mode() {
  local v
  if v=$(prop_get "$STATE_FILE" SECRETS) && [ -n "$v" ]; then printf '%s' "$v"; else printf 'dev'; fi
}

random_secret() {  # 32 random bytes as 64 hex characters
  od -An -N32 -tx1 /dev/urandom | tr -d ' \n'
}

secret_get() {
  local v
  [ -f "$SECRETS_FILE" ] || die "$SECRETS_FILE does not exist. It must have the key $1."
  v=$(prop_get "$SECRETS_FILE" "$1") || die "$SECRETS_FILE has no key $1."
  [ -n "$v" ] || die "The key $1 in $SECRETS_FILE is empty."
  case "$v" in http://*|https://*) ;; *) die "The key $1 in $SECRETS_FILE is not an http(s) URL." ;; esac
  printf '%s' "${v%/}"
}

safe_value() {  # values go into a Compose env file without quotes: allow URL characters only
  case "$2" in *[!A-Za-z0-9._:/?\&=%+,@~-]*) die "The value of $1 has a character that an env file cannot hold." ;; esac
}

run() {
  if [ "$DRY_RUN" = 1 ]; then printf '%s+%s' "$DIM" "$RESET"; printf ' %q' "$@"; printf '\n'; return 0; fi
  "$@"
}

need() { command -v "$1" >/dev/null 2>&1 || die "$1 is not installed. $2"; }

set_name() {
  NAME="$1"
  case "$NAME" in ''|*[!a-z0-9_-]*|[_-]*) die "The name '$NAME' is not valid. Use lower-case letters, digits, '-' and '_'." ;; esac
  STATE_FILE="$STATE_DIR/$NAME.env"
  PUBLIC_URL_FILE="$STATE_DIR/$NAME.public-url"
  TUNNEL_PID_FILE="$STATE_DIR/$NAME.tunnel.pid"
  TUNNEL_LOG_FILE="$STATE_DIR/$NAME.tunnel.log"
}

# Exports the state file into this process, so a shell variable with the same name
# (for example GATEWAY_PORT of another environment) cannot change the environment.
load_state() {
  local line k v
  [ -f "$STATE_FILE" ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|'#'*) continue ;; *=*) ;; *) continue ;; esac
    k="${line%%=*}"; v="${line#*=}"
    export "$k=$v"
  done < "$STATE_FILE"
}

compose() {
  local files=(-f "$ENV_DIR/compose.yml")
  if [ "${COMPOSE_DEBUG:-$(prop_get "$STATE_FILE" DEBUG 2>/dev/null || true)}" = 1 ]; then files+=(-f "$ENV_DIR/compose.debug.yml"); fi
  case "$(prop_get "$STATE_FILE" ISOLATE 2>/dev/null || true)" in
    '') ;;
    no-gateway) files+=(-f "$ENV_DIR/compose.nogateway.yml") ;;
    *) files+=(-f "$ENV_DIR/compose.isolate.yml") ;;
  esac
  if [ "${COMPOSE_ARCWELL:-$(prop_get "$STATE_FILE" ARCWELL 2>/dev/null || true)}" = on ]; then files+=(-f "$ENV_DIR/compose.arcwell.yml"); fi
  if [ "${COMPOSE_PERFECTUM:-$(prop_get "$STATE_FILE" PERFECTUM 2>/dev/null || true)}" = on ]; then files+=(-f "$ENV_DIR/compose.perfectum.yml"); fi
  local envs=(--env-file "$(base_env_file)")
  if [ -f "$STATE_FILE" ]; then envs+=(--env-file "$STATE_FILE"); fi
  load_state
  run docker compose --project-name "$NAME" --project-directory "$ENV_DIR" "${envs[@]}" "${files[@]}" "$@"
}

gateway_url() { printf 'http://localhost:%s' "$(setting GATEWAY_PORT 8000)"; }

# json_get FIELD < json -> top-level string or number field
json_get() {
  if command -v python3 >/dev/null 2>&1; then
    python3 -c 'import json,sys
try:
    v=json.load(sys.stdin).get(sys.argv[1], "")
except Exception:
    v=""
print(v if not isinstance(v,(dict,list)) else json.dumps(v))' "$1"
  else
    sed -n "s/.*\"$1\" *: *\"\{0,1\}\([^\",}]*\).*/\1/p" | head -1
  fi
}

pretty_json() { if command -v python3 >/dev/null 2>&1; then python3 -m json.tool 2>/dev/null || cat; else cat; fi; }

port_in_use() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

gateway_running() {
  [ "$DRY_RUN" = 1 ] && return 1
  [ -n "$(compose ps --status running -q gateway 2>/dev/null || true)" ]
}

tunnel_alive() { [ -f "$TUNNEL_PID_FILE" ] && kill -0 "$(cat "$TUNNEL_PID_FILE")" 2>/dev/null; }

stop_tunnel() {
  if tunnel_alive; then
    info "Stop the tunnel of $NAME"
    run kill "$(cat "$TUNNEL_PID_FILE")" || true
  fi
  [ "$DRY_RUN" = 1 ] || rm -f "$TUNNEL_PID_FILE" "$PUBLIC_URL_FILE"
}

# --- argument parsing ---------------------------------------------------------------------------

OPT_NAME=""; OPT_PORT=""; OPT_UPSTREAMS=""; OPT_GATEWAY=""; OPT_GROUPS=""; OPT_GROUPS_SET=0; OPT_CARE_API=""
OPT_DEBUG=""; OPT_FORCE=0; OPT_SECRETS=""; OPT_ALLOW_DEV=0; OPT_VOLUMES=0; OPT_FOLLOW=1; OPT_TAIL=200; OPT_APPLY=0; OPT_STOP=0
OPT_ARCWELL=""; OPT_AW_PARTNERS=""; OPT_AW_PORTAL=""; OPT_BATTERY=""; OPT_AW_REVIEW=""; OPT_PERFECTUM=""; OPT_PF_API=""
OPT_CUSTOMERS=""; OPT_VEHICLES=""; OPT_TRIPS=""; OPT_TTL=""; OPT_LABEL=""
POSITIONAL=()

parse_opts() {   # parse_opts "allowed options" args...
  local allowed=" $1 "; shift
  local opt val
  while [ $# -gt 0 ]; do
    opt="$1"; val=""
    case "$opt" in
      --*=*) val="${opt#*=}"; opt="${opt%%=*}" ;;
    esac
    case "$opt" in
      --dry-run) DRY_RUN=1; shift; continue ;;
      -h|--help) usage; exit 0 ;;
      --*) case "$allowed" in *" $opt "*) ;; *) die "The option $opt is not valid here. Run: platform/bin/env help" ;; esac ;;
      *) POSITIONAL+=("$opt"); shift; continue ;;
    esac
    case "$opt" in
      --volumes|--debug|--no-debug|--no-follow|--apply|--stop|--force|--dev-secrets|--random-secrets|--allow-dev-secrets) [ -z "$val" ] || die "$opt takes no value." ;;
      *) if [ -z "$val" ]; then [ $# -ge 2 ] || die "$opt needs a value."; val="$2"; shift; fi ;;
    esac
    shift
    case "$opt" in
      --name) OPT_NAME="$val" ;;
      --port) OPT_PORT="$val" ;;
      --upstreams) OPT_UPSTREAMS="$val" ;;
      --gateway) OPT_GATEWAY="$val" ;;
      --virtual-groups) OPT_GROUPS="$val"; OPT_GROUPS_SET=1 ;;
      --care-api) OPT_CARE_API="$val" ;;
      --arcwell) OPT_ARCWELL="$val" ;;
      --arcwell-partners) OPT_AW_PARTNERS="$val" ;;
      --battery-insights) OPT_BATTERY="$val" ;;
      --arcwell-clinical-review) OPT_AW_REVIEW="$val" ;;
      --arcwell-portal-api) OPT_AW_PORTAL="$val" ;;
      --perfectum) OPT_PERFECTUM="$val" ;;
      --perfectum-api) OPT_PF_API="$val" ;;
      --debug) OPT_DEBUG=1 ;;
      --no-debug) OPT_DEBUG=0 ;;
      --volumes) OPT_VOLUMES=1 ;;
      --no-follow) OPT_FOLLOW=0 ;;
      --tail) OPT_TAIL="$val" ;;
      --apply) OPT_APPLY=1 ;;
      --stop) OPT_STOP=1 ;;
      --force) OPT_FORCE=1 ;;
      --dev-secrets) OPT_SECRETS=dev ;;
      --random-secrets) OPT_SECRETS=random ;;
      --allow-dev-secrets) OPT_ALLOW_DEV=1 ;;
      --customers) OPT_CUSTOMERS="$val" ;;
      --vehicles) OPT_VEHICLES="$val" ;;
      --trips) OPT_TRIPS="$val" ;;
      --ttl) OPT_TTL="$val" ;;
      --label) OPT_LABEL="$val" ;;
    esac
  done
  set_name "${OPT_NAME:-${ENV_NAME:-drivelink}}"
}

is_uint() { case "$1" in ''|*[!0-9]*) return 1 ;; *) return 0 ;; esac; }

validate_groups() {
  local list="$1" g
  local IFS=,
  for g in $list; do
    g=$(trim "$g")
    [ -n "$g" ] || continue
    case " $GROUPS_KNOWN " in *" $g "*) ;; *) die "The group '$g' is not known. Groups: $GROUPS_KNOWN" ;; esac
  done
}

# --- commands -----------------------------------------------------------------------------------

UP_OPTS="--name --port --upstreams --gateway --virtual-groups --care-api --debug --no-debug --dev-secrets --random-secrets --force --arcwell --arcwell-partners --arcwell-portal-api --battery-insights --arcwell-clinical-review --perfectum --perfectum-api"

cmd_up() {
  local port upstreams gateway groups debug public_url tsp crm dms insights vmock prev_port care careurl
  local secrets jwt cookie tdkey arcwell awpartners awportal awpayer awnpi awch awbank awreview awportalurl battery awrev
  local perfectum pfapi pfapiurl
  port="${OPT_PORT:-$(setting GATEWAY_PORT 8000)}"
  upstreams="${OPT_UPSTREAMS:-$(setting UPSTREAM_MODE local)}"
  gateway="${OPT_GATEWAY:-$(setting GATEWAY_MODE services)}"
  if [ "$OPT_GROUPS_SET" = 1 ]; then groups="$OPT_GROUPS"; else groups="$(setting GATEWAY_VIRTUAL_GROUPS "")"; fi
  if [ "$OPT_GROUPS_SET" = 1 ] && [ -n "$OPT_GROUPS" ] && [ -z "$OPT_GATEWAY" ]; then gateway=virtual; fi
  debug="${OPT_DEBUG:-$(setting DEBUG 0)}"
  care="${OPT_CARE_API:-$(setting CARE_API_MODE services)}"
  arcwell="${OPT_ARCWELL:-$(setting ARCWELL off)}"
  awpartners="${OPT_AW_PARTNERS:-$(setting ARCWELL_PARTNERS local)}"
  awportal="${OPT_AW_PORTAL:-$(setting ARCWELL_PORTAL_API_MODE services)}"
  # A service that is not built yet has its own choice; an older state file follows the partner choice.
  battery="${OPT_BATTERY:-$(setting BATTERY_INSIGHTS_MODE "$(setting UPSTREAM_MODE "$upstreams")")}"
  awrev="${OPT_AW_REVIEW:-$(setting ARCWELL_CLINICAL_REVIEW_MODE "$(setting ARCWELL_PARTNERS "$awpartners")")}"
  COMPOSE_DEBUG="$debug"
  COMPOSE_ARCWELL="$arcwell"
  perfectum="${OPT_PERFECTUM:-$(setting PERFECTUM off)}"
  pfapi="${OPT_PF_API:-$(setting PERFECTUM_API_MODE services)}"
  COMPOSE_PERFECTUM="$perfectum"
  groups=$(printf '%s' "$groups" | tr -d ' ')

  is_uint "$port" && [ "$port" -ge 1 ] && [ "$port" -le 65535 ] || die "--port must be a number from 1 to 65535."
  case "$upstreams" in local|virtual) ;; *) die "--upstreams must be 'local' or 'virtual'." ;; esac
  case "$gateway" in services|virtual) ;; *) die "--gateway must be 'services' or 'virtual'." ;; esac
  case "$care" in services|virtual) ;; *) die "--care-api must be 'services' or 'virtual'." ;; esac
  case "$arcwell" in on|off) ;; *) die "--arcwell must be 'on' or 'off'." ;; esac
  case "$awpartners" in local|virtual) ;; *) die "--arcwell-partners must be 'local' or 'virtual'." ;; esac
  case "$awportal" in services|virtual) ;; *) die "--arcwell-portal-api must be 'services' or 'virtual'." ;; esac
  case "$battery" in local|virtual) ;; *) die "--battery-insights must be 'local' or 'virtual'." ;; esac
  case "$awrev" in local|virtual) ;; *) die "--arcwell-clinical-review must be 'local' or 'virtual'." ;; esac
  case "$perfectum" in on|off) ;; *) die "--perfectum must be 'on' or 'off'." ;; esac
  case "$pfapi" in services|virtual) ;; *) die "--perfectum-api must be 'services' or 'virtual'." ;; esac
  validate_groups "$groups"
  if [ "$gateway" = services ] && [ -n "$groups" ]; then
    warn "--virtual-groups has no effect with --gateway services. The gateway sends all groups to the services."
  fi

  need docker "Install Docker Desktop or Docker Engine with the Compose plugin."
  [ "$DRY_RUN" = 1 ] || need curl "Install curl."

  # Upstream URLs (ARCHITECTURE.md 7.4). The values never go to the terminal.
  if [ "$upstreams" = virtual ]; then
    tsp=$(secret_get TSP_VS_URL); crm=$(secret_get CRM_VS_URL); dms=$(secret_get DMS_VS_URL)
  else
    tsp=http://upstream-sim:8080; crm=http://upstream-sim:8080; dms=http://upstream-sim:8080
  fi
  # battery-insights-service is in development: the simulator or its virtual service stands in for it.
  insights=http://upstream-sim:8080
  if [ "$battery" = virtual ]; then insights=$(secret_get BATTERY_INSIGHTS_VS_URL); fi
  vmock=""
  if [ "$gateway" = virtual ]; then vmock=$(secret_get MOCK_BASE_URL); fi
  careurl=""
  if [ "$care" = virtual ]; then careurl=$(secret_get CARE_API_VS_URL); fi   # /care/api -> drivelink-care-api

  # Arcwell Health (second demo). The values never go to the terminal.
  awpayer=http://arcwell-partner-sim:8080; awnpi=$awpayer; awch=$awpayer; awbank=$awpayer; awreview=$awpayer; awportalurl=""
  if [ "$arcwell" = on ] && [ "$awpartners" = virtual ]; then
    awpayer=$(secret_get ARCWELL_PAYER_VS_URL); awnpi=$(secret_get ARCWELL_NPI_VS_URL)
    awch=$(secret_get ARCWELL_CLEARINGHOUSE_VS_URL); awbank=$(secret_get ARCWELL_BANK_VS_URL)
  fi
  # clinical-review-service is in development: the simulator or its virtual service stands in for it.
  if [ "$arcwell" = on ] && [ "$awrev" = virtual ]; then awreview=$(secret_get ARCWELL_CLINICAL_REVIEW_VS_URL); fi
  if [ "$arcwell" = on ] && [ "$awportal" = virtual ]; then awportalurl=$(secret_get ARCWELL_PORTAL_API_VS_URL); fi
  # Perfectum (third demo). The value never goes to the terminal.
  pfapiurl=""
  if [ "$perfectum" = on ] && [ "$pfapi" = virtual ]; then pfapiurl=$(secret_get PERFECTUM_API_VS_URL); fi

  # Secrets of the environment. Random on the first "up" of a name; then the same values on each "up".
  if [ -n "$OPT_SECRETS" ]; then secrets="$OPT_SECRETS"
  elif [ -f "$STATE_FILE" ]; then secrets=$(secrets_mode)
  else secrets=random; fi
  if [ "$secrets" = random ] && [ "$OPT_SECRETS" != random ] && [ "$(secrets_mode)" = random ] && \
     jwt=$(prop_get "$STATE_FILE" JWT_SECRET) && cookie=$(prop_get "$STATE_FILE" COOKIE_SECRET) && \
     tdkey=$(prop_get "$STATE_FILE" TEST_DATA_KEY) && [ -n "$jwt" ] && [ -n "$cookie" ] && [ -n "$tdkey" ]; then
    :   # keep the random values of the last "up"
  elif [ "$secrets" = random ]; then
    jwt=$(random_secret); cookie=$(random_secret); tdkey=$(random_secret)
    [ ${#jwt} -eq 64 ] && [ ${#cookie} -eq 64 ] && [ ${#tdkey} -eq 64 ] || die "Cannot read random bytes from /dev/urandom."
  else
    jwt=$(setting_base JWT_SECRET dev-only-change-me)
    cookie=$(setting_base COOKIE_SECRET dev-cookie-secret-change-me)
    tdkey=$(setting_base TEST_DATA_KEY dev-test-data-key)
  fi
  safe_value JWT_SECRET "$jwt"; safe_value COOKIE_SECRET "$cookie"; safe_value TEST_DATA_KEY "$tdkey"

  public_url="http://localhost:$port"
  if tunnel_alive && [ -f "$PUBLIC_URL_FILE" ] && [ "$(setting GATEWAY_PUBLIC_URL "")" = "$(cat "$PUBLIC_URL_FILE")" ]; then
    public_url=$(cat "$PUBLIC_URL_FILE")
  fi

  # A project with this name that "env up" did not start (for example compose.infra.yml alone, which
  # other people use with fixed data store ports): "up" would recreate its data stores without ports.
  if [ ! -f "$STATE_FILE" ] && [ "$OPT_FORCE" = 0 ] && [ "$DRY_RUN" = 0 ] && \
     [ -n "$(docker compose --project-name "$NAME" ps -a -q 2>/dev/null || true)" ]; then
    die "Containers of project '$NAME' exist, but platform/bin/env did not start them. Use another --name, or add --force to replace them."
  fi

  prev_port=$(prop_get "$STATE_FILE" GATEWAY_PORT 2>/dev/null || true)
  if port_in_use "$port" && ! { [ "$prev_port" = "$port" ] && gateway_running; }; then
    if [ "$DRY_RUN" = 1 ]; then warn "Port $port is in use on this host. The real run stops here."
    else die "Port $port is in use on this host. Use another port: platform/bin/env up --name $NAME --port <N>"; fi
  fi

  safe_value TSP_VS_URL "$tsp"; safe_value CRM_VS_URL "$crm"; safe_value DMS_VS_URL "$dms"
  safe_value BATTERY_INSIGHTS_VS_URL "$insights"
  safe_value MOCK_BASE_URL "$vmock"; safe_value GATEWAY_PUBLIC_URL "$public_url"; safe_value CARE_API_VS_URL "$careurl"
  safe_value ARCWELL_PAYER_VS_URL "$awpayer"; safe_value ARCWELL_NPI_VS_URL "$awnpi"; safe_value ARCWELL_CLEARINGHOUSE_VS_URL "$awch"
  safe_value ARCWELL_BANK_VS_URL "$awbank"; safe_value ARCWELL_CLINICAL_REVIEW_VS_URL "$awreview"; safe_value ARCWELL_PORTAL_API_VS_URL "$awportalurl"
  safe_value PERFECTUM_API_VS_URL "$pfapiurl"

  info "Environment $NAME: gateway port $port, upstreams $upstreams, battery-insights $battery, gateway $gateway${groups:+ ($groups)}, care api $care, arcwell $arcwell$([ "$arcwell" = on ] && printf ' (partners %s, portal api %s, clinical review %s)' "$awpartners" "$awportal" "$awrev"), perfectum $perfectum$([ "$perfectum" = on ] && printf ' (patient api %s)' "$pfapi"), secrets $secrets$([ "$debug" = 1 ] && printf ', debug ports')"
  if [ "$DRY_RUN" = 1 ]; then
    say "${DIM}(dry run: the state file $STATE_FILE is not written)${RESET}"
  else
    mkdir -p "$STATE_DIR"
    ( umask 077
      {
        printf '# Written by platform/bin/env up. Do not commit. Holds the secrets and the virtual service URLs.\n'
        printf 'SECRETS=%s\nJWT_SECRET=%s\nCOOKIE_SECRET=%s\nTEST_DATA_KEY=%s\n' "$secrets" "$jwt" "$cookie" "$tdkey"
        printf 'ENV_NAME=%s\nGATEWAY_PORT=%s\nGATEWAY_PUBLIC_URL=%s\n' "$NAME" "$port" "$public_url"
        printf 'UPSTREAM_MODE=%s\nGATEWAY_MODE=%s\nGATEWAY_VIRTUAL_GROUPS=%s\nDEBUG=%s\n' "$upstreams" "$gateway" "$groups" "$debug"
        printf 'TSP_BASE_URL=%s\nCRM_BASE_URL=%s\nDMS_BASE_URL=%s\n' "$tsp" "$crm" "$dms"
        printf 'BATTERY_INSIGHTS_MODE=%s\nBATTERY_INSIGHTS_URL=%s\n' "$battery" "$insights"
        printf 'VIRTUAL_MOBILE_API_URL=%s\n' "$vmock"
        printf 'CARE_API_MODE=%s\nCARE_API_VIRTUAL_URL=%s\n' "$care" "$careurl"
        printf 'ARCWELL=%s\nARCWELL_PARTNERS=%s\nARCWELL_PORTAL_API_MODE=%s\nARCWELL_PORTAL_API_VIRTUAL_URL=%s\n' "$arcwell" "$awpartners" "$awportal" "$awportalurl"
        printf 'ARCWELL_PAYER_BASE_URL=%s\nARCWELL_NPI_BASE_URL=%s\nARCWELL_CLEARINGHOUSE_BASE_URL=%s\n' "$awpayer" "$awnpi" "$awch"
        printf 'ARCWELL_BANK_BASE_URL=%s\nARCWELL_CLINICAL_REVIEW_MODE=%s\nARCWELL_CLINICAL_REVIEW_URL=%s\n' "$awbank" "$awrev" "$awreview"
        printf 'PERFECTUM=%s\nPERFECTUM_API_MODE=%s\nPERFECTUM_API_VIRTUAL_URL=%s\n' "$perfectum" "$pfapi" "$pfapiurl"
      } > "$STATE_FILE.tmp" )
    mv "$STATE_FILE.tmp" "$STATE_FILE"
  fi

  info "Build the images (this can take some minutes the first time)"
  if ! compose build; then
    die "The build failed. Each service folder must have a Dockerfile (see the output above)."
  fi
  info "Start the containers and wait until they are healthy"
  if ! compose up -d --remove-orphans --wait --wait-timeout "$WAIT_TIMEOUT"; then
    compose ps -a || true
    die "Some containers are not healthy. Look at the logs: platform/bin/env logs --name $NAME <service>"
  fi
  [ "$DRY_RUN" = 1 ] && return 0

  wait_baseline
  summary
}

wait_baseline() {
  local url key deadline body status
  url="$(gateway_url)/qe/test-data/v1/packs/baseline"
  key=$(test_data_key)
  deadline=$(( $(date +%s) + BASELINE_TIMEOUT ))
  info "Wait until the baseline pack is READY"
  status=""
  while [ "$(date +%s)" -lt "$deadline" ]; do
    body=$(curl -s --max-time 10 -H "X-Test-Data-Key: $key" "$url" || true)
    status=$(printf '%s' "$body" | json_get status)
    case "$status" in
      READY) say "    baseline pack: READY"; return 0 ;;
      FAILED) printf '%s\n' "$body" | pretty_json >&2; die "The baseline pack is FAILED. Look at: platform/bin/env logs --name $NAME test-data-service" ;;
    esac
    sleep 3
  done
  die "The baseline pack is not READY after ${BASELINE_TIMEOUT}s (last status: ${status:-no answer}). Look at: platform/bin/env logs --name $NAME test-data-service"
}

summary() {
  local gw public groups
  gw=$(gateway_url)
  public=$(setting GATEWAY_PUBLIC_URL "$gw")
  groups=$(setting GATEWAY_VIRTUAL_GROUPS "")
  cat <<EOF

${GREEN}${BOLD}Environment $NAME is ready.${RESET}

  Gateway        $gw        (health: $gw/v1/health)
  Care Console   $gw/care/        (2.0 next: $gw/care/next/)
  Public URL     $( [ "$public" != "$gw" ] && printf '%s' "$public" || printf 'none (run: platform/bin/env expose --name %s)' "$NAME")
  Modes          UPSTREAM_MODE=$(setting UPSTREAM_MODE local)  GATEWAY_MODE=$(setting GATEWAY_MODE services)${groups:+  GATEWAY_VIRTUAL_GROUPS=$groups}  CARE_API_MODE=$(setting CARE_API_MODE services)
  Debug ports    $( [ "$(setting DEBUG 0)" = 1 ] && printf 'on (compose.debug.yml: 7101-7108, 7199)' || printf 'off')
  Secrets        $(secrets_mode)$( [ "$(secrets_mode)" = random ] && printf '  (test data key: platform/bin/env key --name %s)' "$NAME" || printf '  (.env.example values; env expose refuses this environment)')

  Baseline pack (ARCHITECTURE.md section 6)
    Customer     alex.rivera@drivelink.test / demo-password, PIN 1234 (usr-1001)
    Vehicles     DLEV26AURA0000101 (Aurora EV), DLGS25SLACE000202 (Solace ICE)
    Agent        agent@drivelink.test / care-demo

$( [ "$(setting ARCWELL off)" = on ] && printf '  Arcwell Health  %s/arcwell/  (partners %s, portal api %s)\n    Member       maria.delgado@member.arcwell.test / demo-password\n    Provider     frontdesk@harborview.provider.arcwell.test / demo-password\n' "$gw" "$(setting ARCWELL_PARTNERS local)" "$(setting ARCWELL_PORTAL_API_MODE services)")
$( [ "$(setting PERFECTUM off)" = on ] && printf '  Perfectum      %s/perfectum/api/v1  (patient api %s)\n    Patients     tmorgan (Taylor Morgan) and 9 more / Demo2026!, code 123456\n' "$gw" "$(setting PERFECTUM_API_MODE services)")
  New data pack  platform/bin/env pack ev-owner --name $NAME
  Stop           platform/bin/env down --name $NAME
EOF
}

cmd_down() {
  stop_tunnel
  info "Stop environment $NAME$([ "$OPT_VOLUMES" = 1 ] && printf ' and delete its data')"
  if [ "$OPT_VOLUMES" = 1 ]; then compose down --volumes --remove-orphans; else compose down --remove-orphans; fi
}

cmd_reset() {
  OPT_VOLUMES=1
  cmd_down
  cmd_up
}

cmd_status() {
  local gw key code body status
  if [ ! -f "$STATE_FILE" ]; then warn "Environment $NAME has no state file. It was not started with platform/bin/env up."; fi
  info "Containers of $NAME"
  compose ps -a --format 'table {{.Service}}\t{{.State}}\t{{.Status}}'
  [ "$DRY_RUN" = 1 ] && return 0
  gw=$(gateway_url)
  key=$(test_data_key)
  info "Gateway checks ($gw)"
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$gw/v1/health" || true)
  say "    GET /v1/health                      $code"
  body=$(curl -s --max-time 10 -H "X-Test-Data-Key: $key" "$gw/qe/test-data/v1/packs/baseline" || true)
  status=$(printf '%s' "$body" | json_get status)
  say "    baseline pack                       ${status:-no answer}"
  info "Mode"
  say "    UPSTREAM_MODE=$(setting UPSTREAM_MODE local) GATEWAY_MODE=$(setting GATEWAY_MODE services) GATEWAY_VIRTUAL_GROUPS=$(setting GATEWAY_VIRTUAL_GROUPS '') CARE_API_MODE=$(setting CARE_API_MODE services)"
  say "    secrets: $(secrets_mode)"
  if tunnel_alive && [ -f "$PUBLIC_URL_FILE" ]; then say "    public URL: $(cat "$PUBLIC_URL_FILE")"; fi
}

cmd_logs() {
  local args=(logs --tail "$OPT_TAIL")
  is_uint "$OPT_TAIL" || die "--tail must be a number."
  [ "$OPT_FOLLOW" = 1 ] && args+=(--follow)
  if [ "${#POSITIONAL[@]}" -gt 0 ]; then args+=("${POSITIONAL[@]}"); fi
  compose "${args[@]}"
}

cmd_pack() {
  local template body code tmp gw
  [ "${#POSITIONAL[@]}" -ge 1 ] || die "Give a template, for example: platform/bin/env pack ev-owner --customers 2"
  template="${POSITIONAL[0]}"
  case "$template" in *[!a-z0-9-]*) die "The template name '$template' is not valid." ;; esac
  body="{\"template\":\"$template\""
  for pair in "customers:$OPT_CUSTOMERS" "vehiclesPerCustomer:$OPT_VEHICLES" "tripsPerVehicle:$OPT_TRIPS" "ttlMinutes:$OPT_TTL"; do
    local k="${pair%%:*}" v="${pair#*:}"
    [ -n "$v" ] || continue
    is_uint "$v" || die "The value of $k must be a number."
    body="$body,\"$k\":$v"
  done
  local label="${OPT_LABEL:-env-cli $(id -un 2>/dev/null || echo user)}"
  label=$(printf '%s' "$label" | tr -d '"\\')
  body="$body,\"label\":\"$label\"}"
  gw=$(gateway_url)
  info "Make a data pack (template $template) in $NAME" >&2
  if [ "$DRY_RUN" = 1 ]; then
    run curl -sS -X POST "$gw/qe/test-data/v1/packs?wait=true" -H "Content-Type: application/json" -H "X-Test-Data-Key: <TEST_DATA_KEY>" -d "$body"
    return 0
  fi
  need curl "Install curl."
  tmp=$(mktemp)
  code=$(curl -sS -o "$tmp" -w '%{http_code}' --max-time 90 -X POST "$gw/qe/test-data/v1/packs?wait=true" \
    -H "Content-Type: application/json" -H "X-Test-Data-Key: $(test_data_key)" -d "$body" || true)
  pretty_json < "$tmp"
  rm -f "$tmp"
  case "$code" in
    201|200) ;;
    202|504) die "The pack is not READY yet (HTTP $code). Ask again: curl -H 'X-Test-Data-Key: ...' $gw/qe/test-data/v1/packs/<packId>" ;;
    *) die "test-data-service answered HTTP ${code:-000}." ;;
  esac
}

cmd_expose() {
  local port url i
  port=$(setting GATEWAY_PORT 8000)
  if [ "$OPT_STOP" = 1 ]; then stop_tunnel; return 0; fi
  if [ "$(secrets_mode)" != random ] && [ "$OPT_ALLOW_DEV" = 0 ]; then
    die "Environment $NAME uses the dev secrets of .env.example. Anybody who reads the repository knows them, so a public URL is not safe.
  Make random secrets first:  platform/bin/env up --name $NAME --random-secrets
  Or accept the risk:         platform/bin/env expose --name $NAME --allow-dev-secrets"
  fi
  if tunnel_alive && [ -f "$PUBLIC_URL_FILE" ]; then
    url=$(cat "$PUBLIC_URL_FILE")
    info "The tunnel of $NAME is already open"
  else
    if ! command -v cloudflared >/dev/null 2>&1; then
      if [ "$DRY_RUN" = 1 ]; then
        warn "cloudflared is not installed. The real run stops here."
      else
        cat >&2 <<'EOF'
error: cloudflared is not installed. It makes the public HTTPS URL (a Cloudflare quick tunnel, no account).
  macOS:  brew install cloudflared
  Linux:  https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/
Then run: platform/bin/env expose
EOF
        exit 1
      fi
    fi
    [ "$DRY_RUN" = 1 ] || gateway_running || die "Environment $NAME is not running. Start it first: platform/bin/env up --name $NAME"
    info "Open a cloudflared quick tunnel to http://localhost:$port"
    if [ "$DRY_RUN" = 1 ]; then
      run cloudflared tunnel --no-autoupdate --url "http://localhost:$port"
      say "${DIM}(dry run: the URL would go to $PUBLIC_URL_FILE)${RESET}"
      return 0
    fi
    mkdir -p "$STATE_DIR"
    : > "$TUNNEL_LOG_FILE"
    nohup cloudflared tunnel --no-autoupdate --url "http://localhost:$port" >> "$TUNNEL_LOG_FILE" 2>&1 &
    echo $! > "$TUNNEL_PID_FILE"
    url=""
    for i in $(seq 1 60); do
      url=$(grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' "$TUNNEL_LOG_FILE" | head -1 || true)
      [ -n "$url" ] && break
      tunnel_alive || break
      sleep 1
    done
    if [ -z "$url" ]; then
      stop_tunnel
      die "cloudflared gave no URL. Look at $TUNNEL_LOG_FILE"
    fi
    printf '%s\n' "$url" > "$PUBLIC_URL_FILE"
  fi

  if [ "$OPT_APPLY" = 1 ]; then
    info "Set GATEWAY_PUBLIC_URL=$url in care-bff and test-data-service"
    if [ "$DRY_RUN" = 0 ]; then
      sed -e "s#^GATEWAY_PUBLIC_URL=.*#GATEWAY_PUBLIC_URL=$url#" "$STATE_FILE" > "$STATE_FILE.tmp" && mv "$STATE_FILE.tmp" "$STATE_FILE"
      chmod 600 "$STATE_FILE"
    fi
    compose up -d --no-deps --wait care-bff test-data-service
  fi

  cat <<EOF

Public URL of $NAME:  $url
  API (/v1)       $url/v1/health
  Care Console    $url/care/
  Saved in        $PUBLIC_URL_FILE
The tunnel runs in the background (PID $(cat "$TUNNEL_PID_FILE" 2>/dev/null || echo '?')). Close it: platform/bin/env expose --stop --name $NAME
EOF
}

cmd_key() {
  [ -f "$STATE_FILE" ] || die "Environment $NAME has no state file. Start it first: platform/bin/env up --name $NAME"
  local v
  v=$(prop_get "$STATE_FILE" TEST_DATA_KEY) && [ -n "$v" ] || v=$(setting_base TEST_DATA_KEY dev-test-data-key)
  printf '%s\n' "$v"
}

cmd_list() {
  local f n
  [ -d "$STATE_DIR" ] || { say "No environments."; return 0; }
  for f in "$STATE_DIR"/*.env; do
    [ -f "$f" ] || continue
    n=$(basename "$f" .env)
    printf '%-24s port %-6s secrets %-7s upstreams %-8s gateway %-9s care-api %-9s %s\n' "$n" "$(prop_get "$f" GATEWAY_PORT || true)" \
      "$(prop_get "$f" SECRETS || echo dev)" \
      "$(prop_get "$f" UPSTREAM_MODE || true)" "$(prop_get "$f" GATEWAY_MODE || true)" "$(prop_get "$f" CARE_API_MODE || true)" \
      "$(prop_get "$f" GATEWAY_VIRTUAL_GROUPS || true)"
  done
}

# --- isolate: one part alone, with a virtual service at each HTTP seam ---------------------------

cmd_isolate_parse() {
  local part="${1:-}"
  case "$part" in
    care-bff|vehicle-service|care-console|no-gateway) shift ;;
    ''|-*) die "Give a part: platform/bin/env isolate care-bff|vehicle-service|care-console|no-gateway" ;;
    *) die "The part '$part' is not known. Parts: care-bff, vehicle-service, care-console, no-gateway." ;;
  esac
  parse_opts "--name --port" "$@"
  [ -n "$OPT_NAME" ] || set_name "iso-$part"
  cmd_isolate "$part"
}

isolate_summary() {  # isolate_summary part port services keys
  local part="$1" port="$2" vs
  vs=$(printf '%s ' $4 | sed 's/_VS_URL//g' | tr 'A-Z_' 'a-z-')
  printf '\n%s%s%s runs alone in %s.%s Containers: %s\n' "$GREEN" "$BOLD" "$part" "$NAME" "$RESET" "$3"
  printf '  Virtual services   %s\n' "$vs"
  case "$part" in
    care-bff)
      printf '  care-bff           http://localhost:%s  (classic Care Console: http://localhost:%s/care/)\n' "$port" "$port"
      printf '  Component test     ISOLATED_URL=http://localhost:%s uv run --with pytest pytest customer-care/tests/isolated -q\n' "$port" ;;
    vehicle-service)
      printf '  vehicle-service    http://localhost:%s\n' "$port"
      printf '  Component test     ISOLATED_URL=http://localhost:%s uv run --with pytest pytest connected-vehicle/tests/isolated -q\n' "$port" ;;
    care-console)
      printf '  Care Console 2.0   http://localhost:%s/care/next/  (the classic console needs care-bff)\n' "$port" ;;
    no-gateway)
      printf '  Care Console 2.0   http://localhost:%s/care/next/  (the browser calls drivelink-care-api directly)\n' "$port"
      printf '  DriveLink app      Menu -> Demo console -> profile "BlazeMeter cloud": the app calls drivelink-proto directly\n'
      printf '  Not running        the gateway, the services, the data stores, the event bus and the partner stand-ins\n' ;;
  esac
  printf '  Data               the records in the virtual services: Alex Rivera (usr-1001), agent@drivelink.test / care-demo\n'
  printf '  Stop               platform/bin/env down --name %s\n' "$NAME"
}

cmd_isolate() {
  local part="$1" port services build keys k v dev_jwt dev_cookie dev_key
  port="${OPT_PORT:-$(setting ISOLATE_PORT "$( [ "$part" = no-gateway ] && echo 18093 || echo 18090)")}"
  is_uint "$port" && [ "$port" -ge 1 ] && [ "$port" -le 65535 ] || die "--port must be a number from 1 to 65535."
  case "$part" in
    care-bff)        services="care-bff"; build="care-bff"
                     keys="IDENTITY_VS_URL VEHICLE_VS_URL CHARGING_VS_URL AFTERSALES_VS_URL NOTIFICATION_VS_URL BATTERY_INSIGHTS_VS_URL CRM_VS_URL" ;;
    vehicle-service) services="postgres redis kafka vehicle-service"; build="vehicle-service"; keys="IDENTITY_VS_URL TSP_VS_URL" ;;
    care-console)    services="gateway care-console-next"; build="gateway care-console-next"; keys="CARE_API_VS_URL" ;;
    no-gateway)      services="care-console-next"; build="care-console-next"; keys="CARE_API_VS_URL" ;;
  esac
  need docker "Install Docker Desktop or Docker Engine with the Compose plugin."
  if port_in_use "$port" && [ "$(prop_get "$STATE_FILE" ISOLATE_PORT 2>/dev/null || true)" != "$port" ]; then
    die "Port $port is in use on this host. Use another port: platform/bin/env isolate $part --port <N>"
  fi
  dev_jwt=$(setting_base JWT_SECRET dev-only-change-me)
  dev_cookie=$(setting_base COOKIE_SECRET dev-cookie-secret-change-me)
  dev_key=$(setting_base TEST_DATA_KEY dev-test-data-key)
  info "Isolate $part in environment $NAME: port $port"
  if [ "$DRY_RUN" = 1 ]; then
    say "${DIM}(dry run: the state file $STATE_FILE is not written)${RESET}"
  else
    mkdir -p "$STATE_DIR"
    ( umask 077
      {
        printf '# Written by platform/bin/env isolate. Do not commit. Holds the virtual service URLs.\n'
        printf 'SECRETS=dev\nJWT_SECRET=%s\nCOOKIE_SECRET=%s\nTEST_DATA_KEY=%s\n' "$dev_jwt" "$dev_cookie" "$dev_key"
        printf 'ENV_NAME=%s\nISOLATE=%s\nISOLATE_PORT=%s\nGATEWAY_PORT=%s\n' "$NAME" "$part" "$port" "$port"
        for k in $keys; do
          v=$(secret_get "$k"); safe_value "$k" "$v"
          case "$k" in
            TSP_VS_URL) printf 'TSP_BASE_URL=%s\n' "$v" ;;
            CRM_VS_URL) printf 'CRM_BASE_URL=%s\n' "$v" ;;
            *) printf '%s=%s\n' "$k" "$v" ;;
          esac
        done
      } > "$STATE_FILE.tmp" )
    mv "$STATE_FILE.tmp" "$STATE_FILE"
  fi
  info "Build $build"
  # shellcheck disable=SC2086
  compose build $build || die "The build failed."
  info "Start $services (no other containers: the neighbors are virtual services)"
  # shellcheck disable=SC2086
  if ! compose up -d --no-deps --remove-orphans --wait --wait-timeout "$WAIT_TIMEOUT" $services; then
    compose ps -a || true
    die "Some containers are not healthy. Look at the logs: platform/bin/env logs --name $NAME <service>"
  fi
  [ "$DRY_RUN" = 1 ] && return 0
  isolate_summary "$part" "$port" "$services" "$keys"
}

# --- main ---------------------------------------------------------------------------------------

main() {
  local cmd="${1:-help}"
  [ $# -gt 0 ] && shift
  case "$cmd" in
    up)     parse_opts "$UP_OPTS" "$@"; cmd_up ;;
    down)   parse_opts "--name --volumes" "$@"; cmd_down ;;
    reset)  parse_opts "$UP_OPTS" "$@"; cmd_reset ;;
    status) parse_opts "--name" "$@"; cmd_status ;;
    logs)   parse_opts "--name --no-follow --tail" "$@"; cmd_logs ;;
    pack)   parse_opts "--name --customers --vehicles --trips --ttl --label" "$@"; cmd_pack ;;
    expose) parse_opts "--name --apply --stop --allow-dev-secrets" "$@"; cmd_expose ;;
    key)    parse_opts "--name" "$@"; cmd_key ;;
    list)   parse_opts "" "$@"; cmd_list ;;
    isolate) cmd_isolate_parse "$@" ;;
    help|-h|--help) usage ;;
    *) usage >&2; die "Unknown command '$cmd'." ;;
  esac
}

main "$@"
