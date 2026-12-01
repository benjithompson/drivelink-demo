Owner: Energy & Charging

# charging-service

The charging-service keeps the charge settings and the climate presets of each enrolled vehicle. It sends new charge limits to the TSP upstream. The shared contract is [ARCHITECTURE.md](../../ARCHITECTURE.md). The terms are in [GLOSSARY.md](../../GLOSSARY.md).

## Endpoints

| Method and path | Caller | Result |
| --- | --- | --- |
| `GET /v1/vehicles/{vin}/charge-settings` | gateway (customer token) | The charge settings (`getChargeSettings`). |
| `PUT /v1/vehicles/{vin}/charge-settings` | gateway (customer token) | Replaces the charge settings, sends the limits to the TSP, publishes `ChargeSettingsChanged` (`updateChargeSettings`). |
| `GET /v1/vehicles/{vin}/climate-presets` | gateway (customer token) | The climate presets (`getClimatePresets`). |
| `PUT /v1/vehicles/{vin}/climate-presets` | gateway (customer token) | Replaces the climate presets (`updateClimatePresets`). |
| `GET`/`PUT /internal/vehicles/{vin}/charge-settings` | care-bff and other services (`X-Caller`, `X-Actor`) | The same bodies as the public API. No token. |
| `GET`/`DELETE /internal/test-data/packs/{packId}` | test-data-service (`X-Test-Data-Key`) | Test data hook. Counts or deletes `chargeSettings`, `climatePresets`, `owners`. |
| `GET /healthz` | environment | `200` when Mongo and Kafka are up, else `503`. |

The public bodies are in the mobile API contract: [api-platform/contracts/mobile-api/openapi.yaml](../../api-platform/contracts/mobile-api/openapi.yaml). The internal API is in [openapi.yaml](openapi.yaml). To make `openapi.yaml` again, run `.venv/bin/python scripts/export_openapi.py`.

## Rules

- The service accepts a public request only with a valid access token: HS256, `JWT_SECRET`, `iss=drivelink-identity`, `aud=drivelink`. Else it returns `401` with the code `TOKEN_EXPIRED`.
- The service knows the owner of a VIN from its own owner projection. A VIN that the caller does not own gets `404 NOT_FOUND`, as `getChargeSettings/404.unknown-vin.json`.
- An `ICE` car has no charge settings. It gets `404`, as `getChargeSettings/404.ice-no-charging.json`. `EV` and `HYBRID` cars have charge settings.
- Every car has climate presets, also an `ICE` car (remote start with climate).
- A body that is not valid gets `400 INVALID_REQUEST`. The detail names the first bad field, for example `acTargetPct must be a multiple of 10 between 50 and 100.`
- `PUT charge-settings` calls the TSP first. When the TSP fails, the service keeps the old settings, publishes no event and returns `500 INTERNAL`.
- All errors use the `Problem` shape with the content type `application/problem+json`.
- The service reads `X-Correlation-Id` (or makes one) and returns it. It sends it to the TSP and puts it in each event.
- The service sends `X-Scenario` to the TSP unchanged.
- The service writes one JSON line per request to stdout: `ts, level, service, correlationId, method, path, status, ms`.

## Events

| Direction | Topic | Type | Notes |
| --- | --- | --- | --- |
| In | `vehicle.lifecycle.v1` | `VehicleEnrolled` | Writes the owner row and the seed climate presets. For an `EV` or `HYBRID` car, also writes the seed charge settings. Each document gets the `dataPackId` of the event. |
| In | `vehicle.lifecycle.v1` | `VehicleUnenrolled` | Deletes the owner row, the charge settings and the climate presets of the VIN. |
| Out | `energy.charging.v1` | `ChargeSettingsChanged` | `{vin, acTargetPct, dcTargetPct}`. The key is the VIN. |

The consumer group is `charging-service`. On the first start it reads from the earliest offset. It commits after each message. It applies each `eventId` only one time (collection `processed_events`, kept for 30 days).

The seed values are copies of the contract examples: [app/seeds/charge-settings.json](app/seeds/charge-settings.json) is `getChargeSettings/200.default.json`, and [app/seeds/climate-presets.json](app/seeds/climate-presets.json) is `getClimatePresets/200.default.json`. When the contract examples change, copy them again.

## Data

Mongo database `energy`. The service makes its indexes on start-up ([app/store.py](app/store.py)).

| Collection | `_id` | Content |
| --- | --- | --- |
| `owners` | VIN | `ownerUserId, powertrain, model, nickname, dataPackId` |
| `charge_settings` | VIN | `value` (the `ChargeSettings` body), `dataPackId` |
| `climate_presets` | VIN | `value` (the `ClimatePresets` body), `dataPackId` |
| `processed_events` | eventId | `type, processedAt` (TTL index) |

## Settings

| Variable | Default | Use |
| --- | --- | --- |
| `PORT` | `8080` | HTTP port. |
| `JWT_SECRET` | none (required) | Key of the access tokens. |
| `TEST_DATA_ENABLED`, `TEST_DATA_KEY` | `false`, empty | Turn on the test data hooks. Never in production. |
| `MONGO_URL`, `MONGO_DB` | `mongodb://mongo:27017`, `energy` | Data store. |
| `KAFKA_BROKERS` | `kafka:9092` | Event bus. |
| `KAFKA_GROUP` | `charging-service` | Consumer group. Change it only for a test. |
| `TSP_BASE_URL`, `TSP_API_KEY` | `http://upstream-sim:8080`, empty | TSP upstream. The key goes in `X-Tsp-Api-Key`. |
| `TSP_TIMEOUT_S` | `5` | Timeout of a TSP call. |

## Run on your computer

1. Make the virtual environment. It is in `.venv` (git ignores it).

   ```
   uv venv -p 3.12 .venv
   uv pip install -p .venv -r requirements-dev.txt
   ```

2. Start a fake TSP, if you have no upstream-sim:

   ```
   .venv/bin/python -m tests.fakes.fake_tsp --port 17391
   ```

3. Start the service against the dev data stores:

   ```
   PORT=17103 JWT_SECRET=<secret> TEST_DATA_ENABLED=true TEST_DATA_KEY=<key> \
   MONGO_URL=mongodb://localhost:57017 KAFKA_BROKERS=localhost:59092 \
   TSP_BASE_URL=http://127.0.0.1:17391 .venv/bin/python -m app
   ```

## Test

```
.venv/bin/python -m pytest
```

- `tests/test_units.py`: validation messages, token checks, the event handler.
- `tests/test_api.py`: component tests. They use an in-memory store, a recording publisher and the fake TSP in the same process.
- `tests/test_integration.py`: the Mongo store against the dev Mongo (`MONGO_URL`, default `mongodb://localhost:57017`). Pytest skips it when Mongo is not reachable.

## Build

The build context is this folder only.

```
docker build -t charging-service .
```

The image uses `python:3.12-slim` and runs as the user `10001`, not as root. `requirements.txt` pins all packages.

## Known limits

- The service publishes `ChargeSettingsChanged` after it stores the settings. If Kafka is down at that time, the service logs an error and the event is lost. An outbox table would fix this.
- `motor` is the Mongo driver, as the team standard says. The `motor` project is deprecated in favor of the async API of `pymongo`.
