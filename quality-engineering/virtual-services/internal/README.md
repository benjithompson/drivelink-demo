# Internal virtual services: one for each internal API

Owner: Quality Engineering.

This folder has seven BlazeMeter virtual services. Each one stands in for one internal HTTP API of DriveLink. Six of them are recordings of services that run. The seventh, `drivelink-battery-insights`, stands in for a service that is still in development (see [battery-insights: a service in development](#battery-insights-a-service-in-development)). With them, a team can test one part alone: the part runs, and its HTTP neighbors are virtual services. [ARCHITECTURE.md](../../../ARCHITECTURE.md) section 7.4 lists every seam.

Paths on this page are relative to this folder.

## Short answer

The seven virtual services run in account "BlazeMeter SE Demo" (291446), workspace "Ben T" (2194183). The same conformance suite passes on the real services and on the virtual services (measured on 2026-11-21). `platform/bin/env isolate` starts one part alone with these virtual services. The measured results are below.

| Part alone | Containers | Virtual services | Tests (measured) |
| --- | --- | --- | --- |
| care-bff | 1 (care-bff) | identity, vehicle, charging, aftersales, notification, battery-insights, crm | [customer-care/tests/isolated/](../../../customer-care/tests/isolated/): 24 passed in 6 s (measured 2026-11-23) |
| vehicle-service | 4 (vehicle-service, Postgres, Redis, Kafka) | identity, tsp | [connected-vehicle/tests/isolated/](../../../connected-vehicle/tests/isolated/): 6 passed in 3 s |
| Care Console 2.0 | 2 (gateway, care-console-next) | care-api | Sign-in, Customer 360 and an Unlock command in a browser; the Care API part of the conformance suite: 9 passed through the gateway |

A full environment has 14 containers.

## What exists

Location: BlazeMeter cloud, US East, 1 replica, HTTPS endpoint. A request that matches no transaction gets `404` `No match Found`.

| Virtual service | Service id | Virtual service id | Transactions | Stands in for | Callers |
| --- | --- | --- | --- | --- | --- |
| `drivelink-identity` | 448865 | 373430 | 15 | identity-service: `/internal/customers`, `/v1/auth/token` | care-bff, vehicle-service |
| `drivelink-vehicle` | 448866 | 373431 | 32 | vehicle-service: `/internal/vehicles`, `/internal/commands` | care-bff |
| `drivelink-charging` | 448867 | 373432 | 11 | charging-service: `/internal/vehicles/{vin}/charge-settings` | care-bff |
| `drivelink-aftersales` | 448868 | 373433 | 10 | aftersales-service: `/internal/service-centers`, `.../service-requests` | care-bff |
| `drivelink-notification` | 448864 | 373429 | 7 | notification-service: `/internal/alerts` | care-bff |
| `drivelink-care-api` | 448869 | 373434 | 65 | care-bff: `/care/api` | Care Console (classic and 2.0); Care Console 2.0 directly from the browser (no gateway) |
| `drivelink-battery-insights` | 449116 | 374757 | 11 | battery-insights-service (in development): `/internal/vehicles/{vin}/battery-insights` | care-bff |

The endpoints are in `secrets.properties` in the repository root (gitignored): `IDENTITY_VS_URL`, `VEHICLE_VS_URL`, `CHARGING_VS_URL`, `AFTERSALES_VS_URL`, `NOTIFICATION_VS_URL`, `CARE_API_VS_URL`, `BATTERY_INSIGHTS_VS_URL`. No file in the repository has an endpoint or a key.

test-data-service does not use these virtual services. Its job is to write the real data stores.

| File | Content |
| --- | --- |
| [record.py](record.py) | Records the answers of the real APIs from a running environment into `recorded/`. Writes use a new data pack, which it deletes. |
| [recorded/](recorded/) | One JSON file for each recorded answer, with the baseline ids. No token. |
| [build.py](build.py) | Plans the transactions, then makes or updates the services and the virtual services through the REST API. Commands: `plan`, `apply`, `status`, `stop`, `test`. |
| [transactions.json](transactions.json) | The planned transactions of all seven (written by `build.py plan`). The agent token is left out. |
| [conformance/](conformance/) | The consumer contract: what care-bff, vehicle-service and the Care Console need from these APIs. It runs against the real services and against the virtual services. |

## Commands

The key file is `api-key.json` in the repository root, or the path in `BLAZEMETER_API_KEY`. The scripts never print the key or the endpoints. Add `--only <target>` to work on one virtual service (targets: `identity`, `vehicle`, `charging`, `aftersales`, `notification`, `care-api`, `battery-insights`).

```sh
./record.py --name drivelink                      # record again from the environment "drivelink"
./build.py plan                                   # write transactions.json; no BlazeMeter call
./build.py apply                                  # make or update the seven virtual services, deploy, write the URLs
./build.py status
./build.py stop                                   # stop them when nobody uses them
uv run --with pytest python build.py test -q      # the conformance suite against the seven virtual services
```

Run the same suite against the real services of an environment. The internal APIs are only on the environment network, so the suite runs in a container on that network:

```sh
docker run --rm --network drivelink_default -v "$PWD/conformance:/conformance:ro" \
  -e IDENTITY_URL=http://identity-service:8080 -e VEHICLE_URL=http://vehicle-service:8080 \
  -e CHARGING_URL=http://charging-service:8080 -e AFTERSALES_URL=http://aftersales-service:8080 \
  -e NOTIFICATION_URL=http://notification-service:8080 -e CARE_API_URL=http://gateway:8000 \
  python:3.12-slim sh -c "pip install -q pytest && python -m pytest -q -p no:cacheprovider /conformance"
```

| Target | Result (measured 2026-11-21) |
| --- | --- |
| The six virtual services, `build.py test` | 35 passed (with the scenarios and the writes), 16 s |
| The seven virtual services, `build.py test` (measured 2026-11-23) | 43 passed (35 + 8 battery-insights), 23 s |
| `drivelink-care-api` after the token and CORS change, `build.py test -k "care or unavailable"` (measured 2026-11-23) | 18 passed (the cookie checks, the 2 new direct checks, the scenarios), 10 s |
| The real services of environment `drivelink` | 26 passed, 9 skipped (the scenarios, and the writes that would change the baseline pack), 2 s |

## Scenarios

Each virtual service has one failure scenario. The header `X-Scenario: <name>-unavailable` gives `503` problem, code `UNAVAILABLE`, on every path except `/healthz`. care-bff forwards `X-Scenario` to every neighbor, so one header makes one neighbor fail:

| `X-Scenario` | What care-bff shows (measured) |
| --- | --- |
| `identity-unavailable` | Customer 360: the profile slot has an error. Sign-in: `502`. |
| `vehicle-unavailable` | Customer 360: the vehicles slot has an error. |
| `charging-unavailable` | Customer 360: only the charge settings of the EV have an error. Change of the charge limits: `502`. |
| `aftersales-unavailable` | Customer 360: the service centers and the service requests have errors. |
| `notification-unavailable` | Customer 360: the alerts slot has an error. |
| `crm-unavailable` (in `drivelink-crm`) | Customer 360: the CRM contact and the CRM cases have errors. |
| `care-api-unavailable` | Every Care API call: `503`. |

## How the answers work

- The answers are the recorded answers of the real services for the baseline pack: Alex Rivera (`usr-1001`), `DLEV26AURA0000101` (EV), `DLGS25SLACE000202` (ICE). The agent is `agent@drivelink.test` / `care-demo` with the fixed id `usr-9001`.
- An unknown id gets the `404` problem of the real service. A search with no match gets an empty list.
- Query parameters use the `queryParams` matchers of SV. Measured: a `matches_url` regex does not see the query string.
- A command id carries its type, for example `cmd-unlock-x8k2m1qa`. A poll of that id answers `SUCCEEDED` with the right type. Thus a stateless virtual service gives the right answer to each poll.
- `POST /v1/auth/token` with the agent e-mail and password (two `matches_json` body matchers) returns an HS256 token signed with the dev secret `dev-only-change-me`, valid until 2030-01-01. `build.py` makes the token at apply time. It is not in the repository.
- `drivelink-care-api` sets the cookie `care_session=vs-agent-session` at sign-in. Every other Care API call needs that cookie (a `Cookie` header matcher), else `401` as care-bff.
- The demo with no gateway: Care Console 2.0 calls `drivelink-care-api` from the browser, on another origin. The browser does not send the cookie there. So the sign-in answer also has `"token": "vs-agent-session"`, and each call that needs the session has a twin transaction for `Authorization: Bearer vs-agent-session` ("(token)" in the name). Every answer has `Access-Control-Allow-Origin: *` and exposes `X-Correlation-Id`. `OPTIONS /care/api/*` answers the CORS preflight with `204`. Through the gateway, its cors plugin replaces these headers. care-bff has no token mode, so the conformance checks of the token are for the virtual service only.
- Response templates echo `X-Correlation-Id`, the path ids, the charge limits, and the case subject and description (`toJson`).

## Differences from the real services

| Topic | Real service | Virtual service |
| --- | --- | --- |
| State | Stores commands, settings, bookings | No state. A command does not change the lock state; a new booking is not in the list. |
| Validation | `400` for a bad charge limit (for example 85) or a booking without a date | Only an unknown command type gives `400`. |
| Token | Signed with the `JWT_SECRET` of the environment | Signed with the dev secret. It works only where `JWT_SECRET` is `dev-only-change-me` (`env isolate` sets that). |
| Data | Every data pack | The baseline records only |
| `Location` header of a command | `/internal/commands/{id}` | Not sent. care-bff does not read it. |

## battery-insights: a service in development

The upstream virtual services stand in for systems of other companies. `drivelink-battery-insights` shows another case: an **internal** service that the consumer team does not control, and that its owner team (Vehicle Data, [vehicle-data/](../../../vehicle-data/)) has not built yet. There is nothing to record, so `build.py` makes the transactions from the example files of the contract ([vehicle-data/contracts/battery-insights/](../../../vehicle-data/contracts/battery-insights/)). `upstream-sim` serves the same contract for local environments.

| `X-Scenario` | Answer | What care-bff does (measured 2026-11-23, environment `drivelink-vs`) |
| --- | --- | --- |
| none | `200` READY: health 94 %, full-charge range 296 mi | The "Battery health" card shows the values |
| `insights-unavailable` | `503` UNAVAILABLE | Only the battery card has an error; the page loads in 90 ms |
| `insights-slow` | `200` after 4 to 8 s (SV uniform delay) | care-bff stops after its 3 s part timeout; the page loads in 3.0 s with "timeout after 3000 ms" in the card |
| `insights-not-ready` | `202` COMPUTING | The card says "Calculating battery health". Not an error. |
| `insights-bad-data` | `200` with health 112 %, range -12 mi, confidence null, degradation -3.5, computed in 2019 | care-bff rejects the answer and names the 4 values. No value reaches the console. |
| `insights-v2-preview` | `200` with version 2 fields (`sohPct`, `fullChargeRangeKm`) | care-bff rejects the answer: "stateOfHealthPct missing; fullChargeRangeMi missing" |

An EV VIN (`DLEV` + 13 characters) gets insights, so data packs work too. Every other VIN gets `404`.

The conformance suite [conformance/test_battery_insights.py](conformance/test_battery_insights.py) checks a stand-in against the example files. Run it against the virtual service:

```sh
uv run --with pytest python build.py test -q        # the whole suite, with BATTERY_INSIGHTS_URL from secrets.properties
BATTERY_INSIGHTS_URL=<stand-in> INSIGHTS_SCENARIO=insights-v2-preview uv run --with pytest pytest conformance/test_battery_insights.py
```

| Target (measured 2026-11-23) | Result |
| --- | --- |
| `drivelink-battery-insights` | 8 passed in 9 s (`insights-slow` answered after 7.5 s) |
| `upstream-sim` | 8 passed in 8 s |
| Either, with `INSIGHTS_SCENARIO=insights-v2-preview` | 2 failed, 6 passed: "missing fields: fullChargeRangeMi, stateOfHealthPct". This is the contract change that the suite must find before the owner team ships version 2. |

When the Vehicle Data team ships the service, run the same suite against it, then point `BATTERY_INSIGHTS_URL` at it.

## Cost

Each running virtual service uses the SV allowance of the account. Stop them with `./build.py stop` when nobody uses them. `./build.py apply` deploys them again.
