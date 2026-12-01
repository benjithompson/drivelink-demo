Owner: Aftersales

# aftersales-service

The aftersales-service keeps the maintenance record of each enrolled vehicle. It books service appointments at the dealer DMS upstream (SOAP 1.1). The shared contract is [ARCHITECTURE.md](../../ARCHITECTURE.md). The terms are in [GLOSSARY.md](../../GLOSSARY.md).

## Endpoints

| Method and path | Caller | Result |
| --- | --- | --- |
| `GET /v1/vehicles/{vin}/maintenance` | gateway (customer token) | The maintenance record (`getMaintenance`). |
| `POST /v1/vehicles/{vin}/service-requests` | gateway (customer token) | Books an appointment at the DMS. `201 {requestId, status}` (`createServiceRequest`). `channel` is `APP`. |
| `GET /internal/vehicles/{vin}/service-requests` | care-bff (`X-Caller`) | `[{requestId, vin, status, serviceCenterId, preferredDate, dmsAppointmentId, createdAt, channel}]`, newest first. |
| `POST /internal/vehicles/{vin}/service-requests` | care-bff (`X-Caller`, `X-Actor` required) | The same body as the public call. `channel` is `CARE`. |
| `GET /internal/service-centers` | care-bff (`X-Caller`) | The dealers, from DMS `GetDealer` (cached). |
| `GET`/`DELETE /internal/test-data/packs/{packId}` | test-data-service (`X-Test-Data-Key`) | Test data hook. Counts or deletes `maintenance`, `serviceRequests`, `owners`. |
| `GET /healthz` | environment | `200` when Postgres and Kafka are up, else `503`. |

The public bodies are in the mobile API contract: [api-platform/contracts/mobile-api/openapi.yaml](../../api-platform/contracts/mobile-api/openapi.yaml). The internal API is in [openapi.yaml](openapi.yaml). To make `openapi.yaml` again, run `.venv/bin/python scripts/export_openapi.py`.

## Rules

- The service accepts a public request only with a valid access token: HS256, `JWT_SECRET`, `iss=drivelink-identity`, `aud=drivelink`. Else it returns `401` with the code `TOKEN_EXPIRED`.
- The service knows the owner of a VIN from its own owner projection. A VIN that the caller does not own gets `404 NOT_FOUND`, as `getMaintenance/404.not-found.json`.
- `GET maintenance` returns the odometer from the `VehicleEnrolled` event and the plan of the contract example: `getMaintenance/200.default.json` for an `EV`, `200.default-ice.json` for an `ICE` or `HYBRID` car. The service gets `preferredServiceCenter` (`sc-204`) from DMS `GetDealer` and keeps it in a cache for 10 minutes. When the DMS fails, the answer has no `preferredServiceCenter`.
- `POST service-requests` stores the request as `REQUESTED` and calls DMS `BookAppointment`. Then:
  - a `BookAppointmentResponse` sets `CONFIRMED` with the `dmsAppointmentId`, and the service publishes `ServiceRequestConfirmed`;
  - a SOAP `Fault` (for example `NoAvailability` in the scenario `dms-no-slots`) sets `DECLINED`, and the service publishes `ServiceRequestDeclined`;
  - any other DMS failure (network error, HTTP error without a `Fault`) keeps `REQUESTED`, publishes no event and returns `500 INTERNAL`.
- A body that is not valid gets `400 INVALID_REQUEST`. The detail names the first bad field, for example `preferredDate: Field required.`
- All errors use the `Problem` shape with the content type `application/problem+json`.
- The service reads `X-Correlation-Id` (or makes one) and returns it. It sends it to the DMS and puts it in each event.
- The service sends `X-Scenario` to the DMS unchanged. Thus a test can select `dms-no-slots` through the gateway.
- The service writes one JSON line per request to stdout: `ts, level, service, correlationId, method, path, status, ms`.

## Events

| Direction | Topic | Type | Notes |
| --- | --- | --- | --- |
| In | `vehicle.lifecycle.v1` | `VehicleEnrolled` | Writes the owner row and the maintenance record. Each row gets the `dataPackId` of the event. |
| In | `vehicle.lifecycle.v1` | `VehicleUnenrolled` | Deletes the owner row, the maintenance record and the service requests of the VIN. |
| Out | `aftersales.service-request.v1` | `ServiceRequestConfirmed`, `ServiceRequestDeclined` | `{requestId, vin, ownerUserId, dmsAppointmentId?, date, dealerName}`. The key is the VIN. |

The consumer group is `aftersales-service`. On the first start it reads from the earliest offset. It commits after each message. It applies each `eventId` only one time: the table `processed_events` and the change are in one transaction.

A service request gets the `dataPackId` from the `X-Data-Pack-Id` header. When the header is absent, it gets the `dataPackId` of the vehicle.

## Data

Postgres database `aftersales`, role `aftersales_svc`. The service runs the SQL files in [migrations/](migrations/) on start-up. The files are idempotent. A Postgres advisory lock stops two copies from running them at the same time.

| Table | Content |
| --- | --- |
| `owners` | Owner projection: `vin, owner_user_id, powertrain, model, nickname, data_pack_id` |
| `maintenance_records` | `vin, odometer_mi, plan` (jsonb: the maintenance body without `odometerMi`), `data_pack_id` |
| `service_requests` | One row per request, with `status`, `channel`, `actor`, `dms_appointment_id`, `dms_fault`, `data_pack_id` |
| `processed_events` | One row per applied `eventId` |
| `schema_migrations` | The migration files that ran |

## SOAP

[app/dms.py](app/dms.py) makes the SOAP envelopes from string templates and escapes each value. It reads the answers with `xml.etree`. It finds elements by local name, so qualified and unqualified children both work. The `SOAPAction` header is `"urn:dms:BookAppointment"` or `"urn:dms:GetDealer"`. The namespace is `urn:dms:scheduling:v1`.

## Settings

| Variable | Default | Use |
| --- | --- | --- |
| `PORT` | `8080` | HTTP port. |
| `JWT_SECRET` | none (required) | Key of the access tokens. |
| `TEST_DATA_ENABLED`, `TEST_DATA_KEY` | `false`, empty | Turn on the test data hooks. Never in production. |
| `DATABASE_URL` | `postgres://aftersales_svc:aftersales_svc@postgres:5432/aftersales` | Data store. |
| `KAFKA_BROKERS` | `kafka:9092` | Event bus. |
| `KAFKA_GROUP` | `aftersales-service` | Consumer group. Change it only for a test. |
| `DMS_BASE_URL` | `http://upstream-sim:8080` | DMS upstream. |
| `DMS_TIMEOUT_S` | `10` | Timeout of a DMS call. |
| `DMS_DEALER_CODES` | `sc-204,sc-311,sc-415` | Dealers for `GET /internal/service-centers`. |
| `PREFERRED_DEALER_CODE` | `sc-204` | Dealer in `preferredServiceCenter`. |
| `DEALER_CACHE_TTL_S` | `600` | Cache time of a `GetDealer` answer. |

## Run on your computer

1. Make the virtual environment. It is in `.venv` (git ignores it).

   ```
   uv venv -p 3.12 .venv
   uv pip install -p .venv -r requirements-dev.txt
   ```

2. Start a fake DMS, if you have no upstream-sim:

   ```
   .venv/bin/python -m tests.fakes.fake_dms --port 17392
   ```

3. Start the service against the dev data stores:

   ```
   PORT=17104 JWT_SECRET=<secret> TEST_DATA_ENABLED=true TEST_DATA_KEY=<key> \
   DATABASE_URL=postgres://aftersales_svc:aftersales_svc@localhost:55442/aftersales \
   KAFKA_BROKERS=localhost:59092 DMS_BASE_URL=http://127.0.0.1:17392 .venv/bin/python -m app
   ```

## Test

```
.venv/bin/python -m pytest
```

- `tests/test_units.py`: SOAP templates and parsing, token checks, the event handler.
- `tests/test_api.py`: component tests. They use an in-memory store, a recording publisher and the fake DMS in the same process.
- `tests/test_integration.py`: the Postgres store against the dev Postgres (`DATABASE_URL`, default port `55442`). Pytest skips it when Postgres is not reachable.

## Build

The build context is this folder only.

```
docker build -t aftersales-service .
```

The image uses `python:3.12-slim` and runs as the user `10001`, not as root. `requirements.txt` pins all packages.

## Known limits

- The DMS contract has no operation to cancel an appointment. Thus the teardown deletes the service requests here, but the appointments stay in the DMS stand-in.
- The service publishes the result event after it stores the result. If Kafka is down at that time, the service logs an error and the event is lost. An outbox table would fix this.
- `distanceMi` and `openNow` of `preferredServiceCenter` come from the contract example, not from the DMS. The DMS `GetDealer` answer has no such fields.
