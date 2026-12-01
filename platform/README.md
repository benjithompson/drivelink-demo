# Platform

Owner: Platform Engineering.

This folder holds the DriveLink environments: the Docker Compose files and the `platform/bin/env` command. The shared rules are in [ARCHITECTURE.md](../ARCHITECTURE.md). The terms are in [GLOSSARY.md](../GLOSSARY.md).

## What an environment is

An environment is one running copy of the gateway, the services, `upstream-sim`, the data stores and the event bus. `ENV_NAME` names it. The name is also the Docker Compose project name. Thus each environment has its own containers, its own network and its own data volumes.

The gateway is the only entry point. Only the gateway publishes a port on the host (`GATEWAY_PORT`, default `8000`). The services talk to each other on the environment network with the host names of ARCHITECTURE.md section 8.

| Part | Host name | Built from |
| --- | --- | --- |
| Gateway (Kong) | `gateway` | [api-platform/gateway](../api-platform/gateway) |
| Services | `identity-service`, `vehicle-service`, `charging-service`, `aftersales-service`, `notification-service` | the folder of each team |
| Care Console and its BFF | `care-bff` | `customer-care/care-bff` |
| Care Console 2.0 (next), static files | `care-console-next` | `customer-care/care-console-next` |
| Test data management | `test-data-service` | `quality-engineering/test-data/test-data-service` |
| Local stand-in for TSP, CRM, DMS | `upstream-sim` | `quality-engineering/virtual-services/upstream-sim` |
| Data stores and event bus | `postgres`, `mongo`, `redis`, `kafka` | [environments/compose.infra.yml](environments/compose.infra.yml) |

## Files

| File | Content |
| --- | --- |
| [bin/env](bin/env) | The command that starts, stops, checks and exposes environments. It runs the environment engine of Demo Control (`bin/env.py` in the `demo-control` repository). |
| [bin/control](bin/control) | Starts Demo Control (the `demo-control` repository). |
| [environments/compose.yml](environments/compose.yml) | The full environment. It includes `compose.infra.yml`. |
| [environments/compose.infra.yml](environments/compose.infra.yml) | The data stores and the event bus only. Use it alone for service development (it publishes the data store ports). |
| [environments/compose.infra.no-ports.yml](environments/compose.infra.no-ports.yml) | Removes the data store ports in a full environment. |
| [environments/compose.arcwell.yml](environments/compose.arcwell.yml), [environments/compose.perfectum.yml](environments/compose.perfectum.yml) | The overlays of the add-on demos Arcwell Health and Perfectum (`--arcwell on`, `--perfectum on`). Each mounts the `gateway.yml` of its demo into the gateway. |
| [environments/compose.isolate.yml](environments/compose.isolate.yml), [environments/compose.nogateway.yml](environments/compose.nogateway.yml) | The overlays of `env isolate` (one part alone). |
| [environments/compose.debug.yml](environments/compose.debug.yml) | The debug overlay. It publishes the service ports and the data store ports on `127.0.0.1`. |
| [environments/infra/postgres-init.sql](environments/infra/postgres-init.sql) | One database and one owner role per service. |
| [environments/.env.example](environments/.env.example) | The defaults. Copy it to `environments/.env` to change a value. |
| `environments/.state/` | Per environment: the settings of the last `up`, the secrets, the virtual service URLs, the public URL. Git ignores this folder. |

## Quick start

You need Docker with the Compose plugin (v2.24 or later), Python 3.9 or later, and the `demo-control` repository next to this one (or `DEMO_CONTROL_DIR`).

```sh
platform/bin/env up                 # build, start, wait for the baseline pack
platform/bin/env status
platform/bin/env pack ev-owner      # a new data pack; prints the manifest
platform/bin/env down
```

`env up` waits until all containers are healthy and until the baseline pack is `READY` (`GET /qe/test-data/v1/packs/baseline` through the gateway). Then it prints a summary:

| Item | Value |
| --- | --- |
| Gateway | `http://localhost:<port>` |
| Care Console | `http://localhost:<port>/care/` |
| Care Console 2.0 (next) | `http://localhost:<port>/care/next/` |
| Customer | `alex.rivera@drivelink.test` / `demo-password`, PIN `1234` |
| Vehicles | `DLEV26AURA0000101` (Aurora EV), `DLGS25SLACE000202` (Solace ICE) |
| Agent | `agent@drivelink.test` / `care-demo` |

Do not put `platform/bin` on your `PATH`: the name `env` would hide the system command `env`. Use the path `platform/bin/env`.

## Care Console A/B test

The environment runs two versions of the Care Console side by side: Care Console 1.x (classic) in `care-bff` at `/care/`, and Care Console 2.0 (next) in `care-console-next` at `/care/next/`. Both use the API of `care-bff`. `CARE_NEXT_PERCENT` (default `0`, in `environments/.env`) is the share of new agents that `care-bff` sends to next. The agent keeps the version (cookie `care_ui`). `/care/?ui=next` and `/care/?ui=classic` select a version. See [customer-care/tests/ab-comparison/README.md](../customer-care/tests/ab-comparison/README.md).

## Demo Control

`platform/bin/control` starts Demo Control (its own repository, `demo-control`): one local web page that runs the commands below, the virtual services and the tests, and shows the live state on the system map.

## Commands

| Command | Result |
| --- | --- |
| `env up [--name N] [--port P] [--upstreams local\|virtual] [--gateway services\|virtual] [--virtual-groups a,b] [--care-api services\|virtual] [--battery-insights local\|virtual] [--debug\|--no-debug] [--dev-secrets\|--random-secrets] [--force]` | Builds and starts the environment, waits, prints the summary. See [Secrets](#secrets). Each add-on demo adds its options from its demo.json (`--arcwell …`, `--perfectum …`): run `platform/bin/env help` for all options. |
| `env down [--name N] [--volumes]` | Stops the environment. `--volumes` also deletes its data. It also closes the tunnel. |
| `env reset [--name N] [up options]` | `down --volumes`, then `up`. Use it to start with clean data. |
| `env status [--name N]` | The containers and their health, `/v1/health`, the status of the baseline pack, the modes, `secrets: random` or `secrets: dev`. |
| `env key [--name N]` | Prints the `TEST_DATA_KEY` of the environment. This is the only command that prints a secret. |
| `env logs [--name N] [--no-follow] [--tail N] [service]` | The logs of one service or of all services. |
| `env pack <template> [--customers N] [--vehicles N] [--trips N] [--ttl MIN] [--label TEXT]` | Makes a data pack through the gateway and prints the manifest. Templates: `ev-owner`, `ice-owner`, `two-car-household`, `fleet`, `agent`. |
| `env expose [--name N] [--apply] [--stop] [--allow-dev-secrets]` | Opens a public HTTPS URL to the gateway. It refuses an environment with dev secrets. See [Expose an environment](#expose-an-environment). |
| `env list` | The environments that have a state file. |
| `env isolate <part> [--name N] [--port P]` | Starts one part alone, with a virtual service at each of its HTTP seams. Parts: `care-bff`, `vehicle-service`, `care-console`, `no-gateway`. See [Isolate one part](#isolate-one-part). |

Each command accepts `--dry-run`. Then it prints the `docker` and `cloudflared` commands and does not run them.

When you leave out an option of `env up`, the command uses the value of the last `up` of the same environment. For a new environment it uses `environments/.env`, then `environments/.env.example`.

## Secrets

Each environment has three secrets:

| Secret | Used by |
| --- | --- |
| `JWT_SECRET` | identity-service signs the access tokens. The gateway and all services check them. |
| `COOKIE_SECRET` | care-bff signs the session cookie of the Care Console. |
| `TEST_DATA_KEY` | The key for `/qe/test-data` (header `X-Test-Data-Key`) and for the test data hooks of the services. |

The first `env up` of a name makes random values (64 hex characters each). It writes them to `environments/.state/<name>.env` (mode `600`). Each later `up` of the same name uses the same values. `env down --volumes` and `env reset` keep them.

| Option of `env up` | Result | `env status` shows |
| --- | --- | --- |
| none (default, for every name) | Random values on the first `up`, then the same values. | `secrets: random` |
| `--dev-secrets` | The values of `environments/.env` or `.env.example` (`dev-only-change-me`, `dev-cookie-secret-change-me`, `dev-test-data-key`). | `secrets: dev` |
| `--random-secrets` | New random values. The old access tokens and Care Console sessions become invalid. | `secrets: random` |

An environment that an older `env up` started (its state file has no `SECRETS` line) uses the dev values. `env status` shows `secrets: dev` for it.

The state file wins over shell variables. Thus `TEST_DATA_KEY=... platform/bin/env up` does not change the key. Use `--dev-secrets` for the dev values.

Give the key to a test suite with `env key`:

```sh
export TEST_DATA_KEY="$(platform/bin/env key --name drivelink)"
pytest quality-engineering/api-tests
```

`env key` is the only command that prints a secret. Do not paste its output into a ticket, a log or a chat. `env up`, `env status` and the other commands never print a secret or a virtual service URL.

## Modes and seams

A seam is a network connection where a stand-in can replace the real part. Five options select the stand-ins of DriveLink (ARCHITECTURE.md section 7.4). Demo Control (its own repository, `demo-control`) sets them on its **Virtual services** page (one card for each part).

| Seam | Variable | Value `local` / `services` | Value `virtual` |
| --- | --- | --- | --- |
| Services → TSP, CRM, DMS | `UPSTREAM_MODE` (option `--upstreams`) | `local`: `upstream-sim` container (`http://upstream-sim:8080`) | BlazeMeter virtual services `drivelink-tsp`, `drivelink-crm`, `drivelink-dms` |
| care-bff → battery-insights-service (in development, [vehicle-data/](../vehicle-data/)) | `BATTERY_INSIGHTS_MODE` (option `--battery-insights`; default: the value of `--upstreams`) | `local`: `upstream-sim` | BlazeMeter virtual service `drivelink-battery-insights` |
| Gateway → owner services | `GATEWAY_MODE` (option `--gateway`) and `GATEWAY_VIRTUAL_GROUPS` (option `--virtual-groups`) | `services`: the services of this environment | mobile-api virtual service `drivelink-proto`, for all groups or for the listed groups |
| Care Console → Care API (`/care/api`) | `CARE_API_MODE` (option `--care-api`) | `services`: care-bff | BlazeMeter virtual service `drivelink-care-api`. The Care Console files stay on care-bff (classic) and care-console-next (2.0). |
| care-bff and vehicle-service → internal APIs; Care Console → Care API | `env isolate <part>` (not a mode of `env up`) | the services of this environment | `drivelink-identity`, `-vehicle`, `-charging`, `-aftersales`, `-notification`, `-battery-insights`, `-care-api`. See [Isolate one part](#isolate-one-part). |

`env up` reads the virtual service URLs from `secrets.properties` in the repository root. Git ignores that file. The command never prints the URLs. It writes them to `environments/.state/<name>.env` (mode `600`) and gives that file to Docker Compose as an env file.

| Mode | Key in `secrets.properties` | Variable in the environment |
| --- | --- | --- |
| `--upstreams virtual` | `TSP_VS_URL`, `CRM_VS_URL`, `DMS_VS_URL` | `TSP_BASE_URL`, `CRM_BASE_URL`, `DMS_BASE_URL` |
| `--battery-insights virtual` | `BATTERY_INSIGHTS_VS_URL` | `BATTERY_INSIGHTS_URL` (care-bff) |
| `--gateway virtual` | `MOCK_BASE_URL` | `VIRTUAL_MOBILE_API_URL` (gateway) |
| `--care-api virtual` | `CARE_API_VS_URL` | `CARE_API_VIRTUAL_URL` (gateway) |

In `--upstreams local` and `--battery-insights local` the URLs are `http://upstream-sim:8080`. `upstream-sim` runs in all modes.

Examples:

```sh
platform/bin/env up --upstreams virtual                          # services call the BlazeMeter virtual services
platform/bin/env up --gateway virtual                            # the whole /v1 API comes from drivelink-proto
platform/bin/env up --gateway virtual --virtual-groups charging  # only the charging group is virtual
platform/bin/env up --care-api virtual                           # the Care Console API comes from drivelink-care-api
platform/bin/env up --gateway services --care-api services        # back to the services
```

A mode change recreates only the containers whose settings change. The data stays.

Without `env`, give the same env files to Docker Compose:

```sh
docker compose --project-name drivelink --project-directory platform/environments \
  --env-file platform/environments/.env.example --env-file platform/environments/.state/drivelink.env \
  -f platform/environments/compose.yml up -d --build --wait
```

## The second demo: Arcwell Health

`platform/bin/env up --name <env> --arcwell on` adds [Arcwell Health](../demos/arcwell/README.md) to a DriveLink environment: 6 containers (`compose.arcwell.yml`) on the same gateway, Postgres and Kafka. The gateway then routes `/arcwell`. `--arcwell off` removes the containers; the Arcwell databases stay. Its seams: `--arcwell-partners local|virtual`, `--arcwell-portal-api services|virtual` and `--arcwell-clinical-review local|virtual` (the virtual service URLs come from `secrets.properties`).

## The third demo: Perfectum

`platform/bin/env up --name <env> --perfectum on` adds perfectum-api, the Patient API of [Perfectum](../demos/perfectum/README.md), to a DriveLink environment (`compose.perfectum.yml`), on the same gateway and Postgres. The gateway then routes `/perfectum/api`. Its seam: `--perfectum-api services|virtual`.

## Isolate one part

`env isolate` starts one part alone. Each HTTP API that the part calls is a BlazeMeter virtual service, so the other services, their data stores and `upstream-sim` do not run. The overlay [environments/compose.isolate.yml](environments/compose.isolate.yml) sets the URLs. The virtual services are in [quality-engineering/virtual-services/internal/](../quality-engineering/virtual-services/internal/) and [quality-engineering/virtual-services/upstreams/](../quality-engineering/virtual-services/upstreams/).

| Part | Containers | Virtual services (key in `secrets.properties`) | Port `P` (default: `environment.parts` of [demos/drivelink/demo.json](../demos/drivelink/demo.json)) |
| --- | --- | --- | --- |
| `care-bff` | care-bff | `IDENTITY_VS_URL`, `VEHICLE_VS_URL`, `CHARGING_VS_URL`, `AFTERSALES_VS_URL`, `NOTIFICATION_VS_URL`, `BATTERY_INSIGHTS_VS_URL`, `CRM_VS_URL` | care-bff (default 18090): `/care/api` and the classic Care Console at `/care/` |
| `vehicle-service` | vehicle-service, Postgres, Redis, Kafka | `IDENTITY_VS_URL`, `TSP_VS_URL` | vehicle-service (default 18091): `/v1` and `/internal` |
| `care-console` | gateway, care-console-next | `CARE_API_VS_URL` (the gateway variable `CARE_BFF_URL`) | the gateway (default 18092): Care Console 2.0 at `/care/next/` |
| `no-gateway` | care-console-next | `CARE_API_VS_URL` (the container variable `CARE_API_DIRECT_URL`) | care-console-next (default 18093): Care Console 2.0 at `/care/next/` |

```sh
platform/bin/env isolate care-bff                      # name iso-care-bff, http://localhost:18090
ISOLATED_URL=http://localhost:18090 uv run --with pytest pytest customer-care/tests/isolated -q
platform/bin/env down --name iso-care-bff --volumes
```

An isolated part uses the dev secrets: the identity virtual service signs its tokens with the dev `JWT_SECRET`. The data is the baseline records in the virtual services, not data packs. In `care-console`, the gateway sends all of `/care` to `drivelink-care-api`, so only Care Console 2.0 works (care-bff serves the classic console files).

`no-gateway` shows that virtual services can replace the gateway completely. Only the container of Care Console 2.0 runs, and it only serves the console files. The browser calls `drivelink-care-api` directly: the console reads the API address from `/care/next/config.js`, signs in for a bearer token, and the virtual service answers the CORS preflight. The DriveLink app calls `drivelink-proto` directly with its profile "BlazeMeter cloud". See [customer-care/care-console-next/README.md](../customer-care/care-console-next/README.md#runtime-settings).

```sh
platform/bin/env isolate no-gateway                    # name iso-no-gateway, http://localhost:18093/care/next/
platform/bin/env down --name iso-no-gateway
```

## Multiple environments

Give each environment its own name and its own gateway port:

```sh
platform/bin/env up --name drivelink-a --port 8100
platform/bin/env up --name drivelink-b --port 8200 --gateway virtual
platform/bin/env list
platform/bin/env down --name drivelink-b --volumes
```

The data stores of a full environment publish no host port, so the environments do not have port conflicts. The debug overlay uses fixed ports (7101-7108, 7199, 7117, 7132, 7179, 7198, 19092). Use `--debug` for one environment at a time, or set the `*_DEBUG_PORT` variables of [compose.debug.yml](environments/compose.debug.yml) in `environments/.env`.

`env up` does not take over a Compose project that it did not start. An example is a project that runs `compose.infra.yml` alone. `env up` stops with an error, because it would recreate the data stores of that project without their host ports. Use another `--name`, or add `--force`.

## Debug ports

`env up --debug` adds [compose.debug.yml](environments/compose.debug.yml). All ports are on `127.0.0.1`.

| Port | Container |
| --- | --- |
| 7101 | identity-service |
| 7102 | vehicle-service |
| 7103 | charging-service |
| 7104 | aftersales-service |
| 7105 | notification-service |
| 7106 | care-bff |
| 7107 | test-data-service |
| 7108 | care-console-next |
| 7199 | upstream-sim |
| 7198 | gateway status listener (`/status`, `/metrics`) |
| 7132 | postgres |
| 7117 | mongo |
| 7179 | redis |
| 19092 | kafka (external listener, `KAFKA_HOST_PORT`) |

`env up --no-debug` removes the ports again.

## Data stores

Each service owns its own database. A service never reads the database of another service. It uses the internal API or the events of the owner.

| Store | Database or index | Owner service | Owner team | Credentials (development) |
| --- | --- | --- | --- | --- |
| Postgres 17 | `identity` | identity-service | Identity & Access | `identity_svc` / `identity_svc` |
| Postgres 17 | `vehicle` | vehicle-service | Connected Vehicle | `vehicle_svc` / `vehicle_svc` |
| Postgres 17 | `aftersales` | aftersales-service | Aftersales | `aftersales_svc` / `aftersales_svc` |
| Postgres 17 | `tdm` | test-data-service | Quality Engineering | `tdm_svc` / `tdm_svc` |
| Mongo 7 | `energy` | charging-service | Energy & Charging | none |
| Mongo 7 | `notifications` | notification-service | Notifications | none |
| Redis 7 | db `0` | identity-service | Identity & Access | none |
| Redis 7 | db `1` | vehicle-service | Connected Vehicle | none |
| Redpanda (Kafka API) | topics of ARCHITECTURE.md section 5 | the producer of each topic | — | none |

[postgres-init.sql](environments/infra/postgres-init.sql) makes the databases and the roles when the `pgdata` volume is new. Each service makes its own tables on start-up. To add a database, change that file with a pull request to Platform Engineering. A changed init file has an effect only on a new volume: run `env reset`.

## Expose an environment

Perfecto devices, Perfecto desktop browsers and BlazeMeter run outside your computer. They need a public HTTPS URL to the gateway. `env expose` opens a Cloudflare quick tunnel. A quick tunnel needs no Cloudflare account.

`env expose` refuses an environment with dev secrets (`secrets: dev`). Everybody who can read this repository knows the dev values, so with a public URL anybody could sign a token or delete data packs. Make random secrets first with `env up --random-secrets`. Use `--allow-dev-secrets` only when you accept that risk.

1. Install `cloudflared`. On macOS: `brew install cloudflared`. On Linux: see the [Cloudflare downloads page](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/).
2. Start the environment: `platform/bin/env up`. The summary must show `Secrets random`.
3. Open the tunnel: `platform/bin/env expose`. Add `--apply` to also put the public URL into the data pack manifests and the Care Console links (`GATEWAY_PUBLIC_URL`).
4. Use the printed URL, for example `https://<random>.trycloudflare.com/v1/health`. The command also writes it to `environments/.state/<name>.public-url`.
5. Close the tunnel: `platform/bin/env expose --stop` (or `env down`).

The tunnel runs in the background (`cloudflared tunnel --url http://localhost:<port>`). Its log is `environments/.state/<name>.tunnel.log`. Each new tunnel has a new URL.

Anybody with the URL can call the gateway. The `/v1` routes need a token and `/qe/test-data` needs the test data key, but `/care` and `/v1/auth/token` are open. Close the tunnel when you do not use it. All requests through the tunnel come from one address, so the gateway reads the client IP from `X-Forwarded-For` for the rate limit.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `Port 8000 is in use on this host` | Another program uses the port. Use `--port`, for example `env up --port 8100`. |
| `Containers of project '<name>' exist, but platform/bin/env did not start them` | Another person or tool runs a project with this name. Use another `--name`. Use `--force` only when you want to replace it. |
| `secrets.properties has no key TSP_VS_URL` | Virtual mode needs the virtual service URLs. Add the keys to `secrets.properties`, or use `--upstreams local`. |
| `Some containers are not healthy` | Run `env status`, then `env logs <service>`. A service is healthy when `GET /healthz` gives `200`. |
| A health check fails, but the service works | The health checks use `node` (Node.js services) or `python3` (Python services) in the image. For an image without them, set `HEALTHCHECK_NODE` or `HEALTHCHECK_PYTHON` in `environments/.env`, for example `HEALTHCHECK_NODE=wget -qO- http://127.0.0.1:8080/healthz`. |
| `The baseline pack is not READY` | Run `env logs test-data-service`. The pack needs identity, vehicle, charging, aftersales, notification and the upstreams. Run `env reset` to make it again from clean data. |
| The gateway does not start | Run `env logs gateway`. The first line shows the mode. A bad mode, an unknown group or a missing `VIRTUAL_MOBILE_API_URL` stops the gateway. |
| `401` with `code` `TOKEN_EXPIRED` | The token is missing, expired, or signed with another `JWT_SECRET`. Get a new token with `POST /v1/auth/token`. |
| `401` on `/qe/test-data` | Send the header `X-Test-Data-Key` with the key of the environment: `platform/bin/env key --name <name>`. The key `dev-test-data-key` works only in an environment with `secrets: dev`. |
| `env expose` stops with "uses the dev secrets" | Run `env up --name <name> --random-secrets`, then `env expose` again. Give the new key (`env key`) to your tests. |
| `429` with `code` `RATE_LIMITED` | More than `RATE_LIMIT_PER_MINUTE` requests per minute from one IP. Set a higher value (or `0`) in `environments/.env`, then run `env up` again. |
| `503` with `detail` `name resolution failed` | The service of that route does not run. Run `env status`. |
| A wrong mode | `env status` shows the modes. The answer header `X-Gateway-Route` shows the route (for example `vehicles-virtual`). |
