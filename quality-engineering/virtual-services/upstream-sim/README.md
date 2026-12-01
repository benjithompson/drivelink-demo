Owner: Quality Engineering

# upstream-sim

`upstream-sim` is the local stand-in for the three upstreams: TSP, CRM and DMS. The environment uses it in mode `local` (`UPSTREAM_MODE=local`). In mode `virtual`, the BlazeMeter virtual services `drivelink-tsp`, `drivelink-crm` and `drivelink-dms` replace it. Both stand-ins implement the same contract: [ARCHITECTURE.md section 7](../../../ARCHITECTURE.md#7-upstream-contracts-and-virtual-services).

It also stands in for `battery-insights-service`, an internal service that the Vehicle Data team still develops ([vehicle-data/](../../../vehicle-data/)). In mode `virtual`, the virtual service `drivelink-battery-insights` replaces it. That part has no state.

The state is in memory. A restart clears it. A new `upstream-sim` container (for example after `platform/bin/env up` rebuilds it) has no TSP enrollments, so the baseline cars answer `502` for their status. Make the baseline pack again: `POST /qe/test-data/v1/baseline` with the test data key of the environment.

## Contract files

| Upstream | File | Use |
| --- | --- | --- |
| TSP (REST/JSON) | [contracts/tsp.openapi.yaml](contracts/tsp.openapi.yaml) | Import into BlazeMeter to build `drivelink-tsp`. |
| CRM (REST/JSON) | [contracts/crm.openapi.yaml](contracts/crm.openapi.yaml) | Import into BlazeMeter to build `drivelink-crm`. |
| DMS (SOAP 1.1) | [contracts/dms-samples/](contracts/dms-samples/) | `ServiceScheduling.wsdl`, plus one request and one response file for each action and each fault. |

## Endpoints

| Path | Purpose |
| --- | --- |
| `/tsp/v1/...` | TSP: enrollments, car state, commands, command polls, charge limits. |
| `/crm/v2/...` | CRM: contacts and cases. |
| `POST /dms/ServiceScheduling.svc` | DMS: SOAP actions `urn:dms:BookAppointment` and `urn:dms:GetDealer`. `GET ?wsdl` returns the WSDL. |
| `GET /internal/vehicles/{vin}/battery-insights` | battery-insights-service (in development). Contract: [vehicle-data/contracts/battery-insights/openapi.yaml](../../../vehicle-data/contracts/battery-insights/openapi.yaml). An EV VIN gets insights; every other VIN gets `404`. |
| `GET /healthz` | Health. |
| `GET /__sim/state` | Dump of all state and counts. For debugging. |
| `POST /__sim/reset` | Clear all state. |

An unknown path returns `404` with a problem body.

## Scenarios

A test selects a failure with the request header `X-Scenario`. The services forward it unchanged.

| Scenario | Upstream | Behavior |
| --- | --- | --- |
| `vehicle-offline` | TSP | Commands return `409 {"code":"VEHICLE_OFFLINE"}`. State has `connectivity: OFFLINE`. |
| `command-fails` | TSP | Poll 1 is `PENDING`. Then `FAILED`, reason `DOOR_OPEN`. |
| `slow-vehicle` | TSP | Polls 1 to 8 are `PENDING`. Then `SUCCEEDED`. Each TSP call waits 2 to 3 s more. |
| `vehicle-asleep` | TSP | Polls 1 and 2 are `PENDING` with reason `WAKING`. Polls 3 and 4 are `PENDING`. Then `SUCCEEDED`. |
| `command-timeout` | TSP | Polls are always `PENDING`. |
| `server-error` | TSP | Every TSP call returns `500`. |
| `crm-unavailable` | CRM | Every CRM call returns `503`. |
| `dms-no-slots` | DMS | `BookAppointment` returns a SOAP fault: `soap:Server`, `NoAvailability` (HTTP `500`). |
| `insights-unavailable` | battery-insights | `503`, code `UNAVAILABLE`. |
| `insights-slow` | battery-insights | The default answer after 4 to 8 s. |
| `insights-not-ready` | battery-insights | `202`, status `COMPUTING`. |
| `insights-bad-data` | battery-insights | `200` with values that are not possible: health 112 %, range -12 mi, confidence `null`, degradation -3.5, computed in 2019. |
| `insights-v2-preview` | battery-insights | `200` with the planned version 2 fields (`sohPct`, `fullChargeRangeKm`). |

Rules for commands:

- The poll number comes from the header `X-Poll-Attempt`. Without the header, the sim counts the polls of each command.
- A poll without `X-Scenario` uses the scenario of the command request.
- The command request changes the car state at once (`LOCK`, `UNLOCK`, `START`, `STOP`). In `command-fails` and `command-timeout` the state does not change, because the command does not succeed.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8080` | Listen port. |
| `SIM_LATENCY_MS` | `20` | Added latency for each upstream call. |
| `SIM_SLOW_MIN_MS`, `SIM_SLOW_MAX_MS` | `2000`, `3000` | Added latency in scenario `slow-vehicle`. |
| `SIM_INSIGHTS_SLOW_MIN_MS`, `SIM_INSIGHTS_SLOW_MAX_MS` | `4000`, `8000` | Latency in scenario `insights-slow`. |
| `TSP_API_KEY` | empty | When set, the sim requires this `X-Tsp-Api-Key`. When empty, it accepts any value. |
| `CRM_API_TOKEN` | empty | When set, the sim requires `Authorization: Bearer <token>`. When empty, it accepts any value. |

## Run and test

```sh
uv venv --python 3.12 .venv && uv pip install --python .venv/bin/python -r requirements-dev.txt
.venv/bin/pytest -q                                   # in process
.venv/bin/uvicorn app.main:app --port 17199           # local server
docker build -t drivelink/upstream-sim .
```

The tests are also the upstream conformance tests. To run them against a running stand-in, set `UPSTREAM_BASE_URL`. The tests that need `/__sim/*` are skipped.

```sh
UPSTREAM_BASE_URL=http://localhost:17199 .venv/bin/pytest -q
UPSTREAM_BASE_URL=https://<virtual-service-host> TSP_API_KEY=... CRM_API_TOKEN=... .venv/bin/pytest -q
```

## Example calls

```sh
B=http://localhost:17199
curl -s -X POST $B/tsp/v1/enrollments -H 'Content-Type: application/json' \
  -d '{"vin":"DLEV26WALK0000001","powertrain":"EV","locked":true,"batteryPct":72,"rangeMi":226,"odometerMi":18452,"lat":33.6189,"lon":-117.9298,"acTargetPct":80,"dcTargetPct":90}'
curl -s -X POST $B/tsp/v1/vehicles/DLEV26WALK0000001/commands -H 'Content-Type: application/json' -d '{"type":"UNLOCK"}'
curl -s -H 'X-Poll-Attempt: 3' $B/tsp/v1/commands/<tspCommandId>
curl -s -X POST $B/dms/ServiceScheduling.svc -H 'Content-Type: text/xml; charset=utf-8' \
  -H 'SOAPAction: "urn:dms:BookAppointment"' --data-binary @contracts/dms-samples/BookAppointment.request.xml
```
