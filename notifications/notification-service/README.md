Owner: Notifications team

# notification-service

The notification-service keeps the alert inbox of each customer. It reads events from the event bus and makes alerts from them. The DriveLink app reads the alerts through the public mobile API. The contract for this service is [ARCHITECTURE.md](../../ARCHITECTURE.md) (sections 2, 4 and 5).

## What the service does

| Area | Endpoints | Notes |
| --- | --- | --- |
| Public mobile API | `GET /v1/alerts`, `POST /v1/alerts/{alertId}/read` | The bodies match the public contract in [api-platform/contracts/mobile-api/openapi.yaml](../../api-platform/contracts/mobile-api/openapi.yaml). |
| Internal API | `GET /internal/alerts?userId=&vin=` | The public alert shape plus `userId`. Give `userId`, `vin`, or both. See [openapi.yaml](openapi.yaml). |
| Test data hooks | `POST /internal/test-data/alerts`, `GET`/`DELETE /internal/test-data/packs/{packId}` | On only when `TEST_DATA_ENABLED=true`. They need `X-Test-Data-Key`. |
| Health | `GET /healthz` | Checks Mongo and the Kafka consumer. |

## Alerts

- `GET /v1/alerts` returns the alerts of the token user, newest first. The service returns at most 100 alerts. The query parameter `vin` limits the list to one car.
- `POST /v1/alerts/{alertId}/read` returns `204`. An unknown alert, or an alert of another customer, gives `404` with code `NOT_FOUND`.
- An alert id is `alr-` and 12 random hex characters. A seeded alert can have a fixed id (for example `alr-901`).
- `createdAt` is the `occurredAt` time of the event, in ISO-8601 without milliseconds.

## Events

The service reads these topics with the consumer group `notification-service`. On the first start it reads from the earliest offset.

| Topic | Event | Result |
| --- | --- | --- |
| `vehicle.lifecycle.v1` | `VehicleEnrolled` | No alert. The service stores the owner projection: VIN, `ownerUserId`, nickname, model. |
| `vehicle.lifecycle.v1` | `VehicleUnenrolled` | Deletes the alerts and the owner projection row of the VIN. |
| `vehicle.command.v1` | `CommandCompleted`, type `UNLOCK`, status `SUCCEEDED` | `DOOR_UNLOCKED`, `INFO`, "Vehicle unlocked", "<nickname> was unlocked." |
| `vehicle.command.v1` | `CommandCompleted`, status `FAILED`, reason `DOOR_OPEN` | `DOOR_OPEN`, `WARN`, "Command failed", "<nickname>: a door is open." Other failures make no alert. |
| `aftersales.service-request.v1` | `ServiceRequestConfirmed` | `SERVICE_DUE`, `INFO`, "Service appointment confirmed", "<date> at <dealer>." |
| `aftersales.service-request.v1` | `ServiceRequestDeclined` | No alert. |
| `identity.customer.v1` | `CustomerDeleted` | Deletes the alerts and the owner projection rows of the user. |
| `identity.customer.v1` | `CustomerRegistered` | No alert. |

- The alert owner is `ownerUserId` of the event. When the event has no owner, the service uses the owner projection.
- The nickname is `nickname` of the event. When the event has no nickname, the service uses the owner projection (nickname, then model, then VIN).
- The service copies `dataPackId` of the envelope onto each alert and each owner projection row.
- The service is idempotent on `eventId`. It stores each processed `eventId` in `processed_events` for 30 days (TTL index). Each alert also has `sourceEventId` with a unique index. Thus a repeated event never makes a second alert.
- An error in the handler makes Kafka deliver the message again. A message that is not JSON is logged and skipped.

## Test data hooks

- `POST /internal/test-data/alerts` stores one alert: `{userId,vin,type,severity,title,body,createdAt,read}` and an optional `id`. The service copies `X-Data-Pack-Id` into `dataPackId`. A duplicate `id` gives `409`. test-data-service uses this hook for the two baseline alerts of `listAlerts/200.default.json`.
- `GET /internal/test-data/packs/{packId}` returns `{"packId","service":"notification-service","counts":{"alerts":n,"vehicleOwners":n}}`.
- `DELETE /internal/test-data/packs/{packId}` deletes the alerts and the owner projection rows of the pack. It returns the same entities under `deleted`.
- The teardown keeps the `processed_events` records. Thus an event of a deleted pack cannot make an alert again. The TTL index removes them after 30 days.

## Settings

| Variable | Default | Use |
| --- | --- | --- |
| `PORT` | `8080` | HTTP port |
| `JWT_SECRET` | `dev-only-change-me` | Checks the access tokens (HS256, `iss=drivelink-identity`, `aud=drivelink`) |
| `MONGO_URL`, `MONGO_DB` | `mongodb://mongo:27017`, `notifications` | Mongo database |
| `KAFKA_BROKERS` | `kafka:9092` | Event bus, comma-separated |
| `TEST_DATA_ENABLED`, `TEST_DATA_KEY` | `false`, empty | Test data hooks |

## Common rules

- The service reads `X-Correlation-Id` (or makes one). It returns the value in the response and logs it.
- The service calls no upstream system. Thus it has no `X-Scenario` to forward.
- The service writes one JSON line per request to stdout: `ts, level, service, correlationId, method, path, status, ms`. It also writes one JSON line per event, with the `correlationId` of the envelope.
- The service makes its Mongo indexes on each start-up. This is idempotent.

## Run the tests

```
npm ci
npm test
```

The test `datastores.test.js` uses the dev Mongo (`mongodb://localhost:57017`, database `notifications`). It skips when Mongo is not reachable. Set `IT_MONGO_URL` to use another Mongo. The test does not publish to Kafka, because other services read the same topics. The other tests use an in-memory store.

## Run the service on your computer

```
MONGO_URL=mongodb://localhost:57017 MONGO_DB=notifications KAFKA_BROKERS=localhost:59092 PORT=17105 \
TEST_DATA_ENABLED=true TEST_DATA_KEY=dev-test-data-key npm start
```

## Build the image

```
docker build -t drivelink/notification-service .
```
