Owner: Connected Vehicle team

# vehicle-service

The vehicle-service keeps the vehicle registry of DriveLink. It reads the vehicle state from the TSP. It sends remote commands to the TSP and records their results. It also keeps the trips of each car.

The shared contract is in [ARCHITECTURE.md](../../ARCHITECTURE.md). The terms are in [GLOSSARY.md](../../GLOSSARY.md).

## What the service does

| Area | Behavior |
| --- | --- |
| Public API (`/v1`) | `listVehicles`, `getVehicleStatus`, `sendCommand`, `getCommand`, `getVehicleLocation`, `listTrips`. The contract is [api-platform/contracts/mobile-api/openapi.yaml](../../api-platform/contracts/mobile-api/openapi.yaml). |
| Internal API (`/internal`) | Enrollment, registry lookups, status, agent commands, command history, unenrollment. See [openapi.yaml](openapi.yaml). |
| Test data hooks | `GET` and `DELETE /internal/test-data/packs/{packId}`. They are on only when `TEST_DATA_ENABLED=true`. |
| Events | `VehicleEnrolled` and `VehicleUnenrolled` on `vehicle.lifecycle.v1`. `CommandCompleted` on `vehicle.command.v1`. The key is the VIN. |
| Data stores | Postgres database `vehicle` (tables `vehicles`, `commands`, `trips`). Redis db 1 (status cache and PIN cache). |
| Upstream | TSP (`TSP_BASE_URL`, header `X-Tsp-Api-Key`). |
| Peer service | identity-service, for the PIN of the customer. |

### Status

The service gets the state of the car from the TSP (`GET /tsp/v1/vehicles/{vin}/state`). It adds the registry data and makes the full `VehicleStatus` of the contract. The TSP state has no doors, windows, tires, climate or charging details. These fields get realistic default values, the same as the contract examples. When the TSP state has one of these fields, the service uses the TSP value.

The service keeps the TSP state in Redis for 5 seconds, per VIN and per scenario. A new command and a completed command delete the cache entry of the car.

### Commands

1. `sendCommand` checks the command type and the 4-digit PIN.
2. The service gets the PIN from identity-service (`GET /internal/customers/{userId}`, `X-Caller: vehicle-service`). It keeps a SHA-256 digest of the PIN in Redis for 60 seconds. It never stores the PIN itself. When the PIN does not agree with the digest, the service asks identity-service again.
3. A wrong PIN gives `403 INVALID_PIN`.
4. The service sends the command to the TSP. A TSP `409` gives `409 VEHICLE_OFFLINE`.
5. The service stores the command as `QUEUED` and answers `202`.
6. Each `getCommand` call on an open command adds 1 to `poll_count`. The service then asks the TSP with `X-Poll-Attempt` = `poll_count`. The service ignores the `X-Poll-Attempt` header of the app.
7. When a poll first gets `SUCCEEDED` or `FAILED`, the service stores the result, deletes the status cache entry and publishes `CommandCompleted`. The store and the publish are in one database transaction. If Kafka refuses the event, the command stays open, and the next poll tries again.
8. After the final status, `getCommand` answers from the database. It does not call the TSP.
9. The service has no command timeout. A command that stays `PENDING` stays `PENDING`. The app stops polling after 60 seconds.

Agent commands use `POST /internal/vehicles/{vin}/commands` with `X-Actor`, and `GET /internal/commands/{commandId}` for the poll.

### Ownership

A customer sees only the cars that have the customer's `userId` as owner. A VIN of another customer gives `404 NOT_FOUND`. A command of another customer also gives `404 NOT_FOUND`.

### Scenarios

The service forwards `X-Scenario` unchanged to every TSP call. Thus a test can select a TSP behavior end to end, for example `vehicle-offline` or `command-fails`.

### Errors

All errors use the problem shape of the contract (`application/problem+json`). An upstream failure gives `500 INTERNAL` on `/v1`, because the public contract has no `502`. The same failure gives `502` on `/internal`.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8080` | HTTP port. |
| `JWT_SECRET` | `dev-only-change-me` | HS256 secret of the access tokens (issuer `drivelink-identity`, audience `drivelink`). |
| `DATABASE_URL` | `postgres://vehicle_svc:vehicle_svc@postgres:5432/vehicle` | Postgres database. |
| `REDIS_URL` | `redis://redis:6379/1` | Redis db 1. |
| `KAFKA_BROKERS` | `kafka:9092` | Comma-separated broker list. |
| `TSP_BASE_URL` | `http://upstream-sim:8080` | TSP stand-in. |
| `TSP_API_KEY` | empty | Value of `X-Tsp-Api-Key`. |
| `IDENTITY_URL` | `http://identity-service:8080` | identity-service. |
| `TEST_DATA_ENABLED` | `false` | `true` turns on the test data hooks. Never set it in production. |
| `TEST_DATA_KEY` | empty | Required value of `X-Test-Data-Key`. |
| `UPSTREAM_TIMEOUT_MS` | `5000` | Timeout of each TSP and identity-service call. GET calls get one retry. |
| `LOG_LEVEL` | `info` | `debug` also logs each outbound call. |

The service writes one JSON line per request to stdout: `ts, level, service, correlationId, method, path, status, ms`.

## Start-up

The service runs the SQL files in [migrations/](migrations/) on each start. The files are idempotent. If Postgres is not ready, the service tries again for 60 seconds. The service can start before Kafka. `GET /healthz` then answers `503` until Kafka is up. Redis is a cache only. When Redis is down, the service still answers, and `/healthz` shows `"redis":"DOWN"`.

## Run the tests

```
npm ci
npm test
```

The unit tests need no data store. The component test uses the dev data stores on the host. It skips when a data store is not reachable. Change the targets with these variables:

| Variable | Default |
| --- | --- |
| `TEST_DATABASE_URL` | `postgres://vehicle_svc:vehicle_svc@localhost:55442/vehicle` |
| `TEST_REDIS_URL` | `redis://localhost:56379/1` |
| `TEST_KAFKA_BROKERS` | `localhost:59092` |

The component test starts a fake TSP and a fake identity-service in the test process ([test/fakes/](test/fakes/)). The fake TSP keeps the lock state, answers polls by `X-Poll-Attempt`, and supports the scenarios `vehicle-offline`, `command-fails`, `vehicle-asleep`, `command-timeout`, `slow-vehicle` and `server-error`.

The isolated tests in [../tests/isolated/](../tests/isolated/) run the container image instead. Its two HTTP neighbors are the shared BlazeMeter virtual services `drivelink-identity` and `drivelink-tsp`. Quality Engineering checks those against the real APIs with a contract suite.

```
platform/bin/env isolate vehicle-service --port 18091
ISOLATED_URL=http://localhost:18091 uv run --with pytest pytest connected-vehicle/tests/isolated -q
platform/bin/env down --name iso-vehicle-service --volumes
```

## Run the service on the host

1. Start the fakes:

   ```
   TSP_API_KEY=dev-tsp-key FAKE_CUSTOMERS='{"usr-1001":{"pin":"1234"}}' npm run fakes -- 17291 17292
   ```

2. Start the service:

   ```
   PORT=17102 JWT_SECRET=dev-only-change-me TEST_DATA_ENABLED=true TEST_DATA_KEY=dev-test-data-key \
   DATABASE_URL=postgres://vehicle_svc:vehicle_svc@localhost:55442/vehicle \
   REDIS_URL=redis://localhost:56379/1 KAFKA_BROKERS=localhost:59092 \
   TSP_BASE_URL=http://127.0.0.1:17291 TSP_API_KEY=dev-tsp-key IDENTITY_URL=http://127.0.0.1:17292 \
   npm start
   ```

3. Enroll a car:

   ```
   curl -X POST localhost:17102/internal/vehicles -H 'content-type: application/json' \
     -d '{"vin":"DLEV26AURA0000101","ownerUserId":"usr-1001","model":"Aurora EV","year":2026,"powertrain":"EV","nickname":"Aurora","imageKey":"crossover-glacier-blue","trips":5}'
   ```

4. Make an access token:

   ```
   node -e 'import("./src/auth.js").then(m => console.log(m.mintToken("dev-only-change-me", {sub: "usr-1001"})))'
   ```

5. Call the public API with `Authorization: Bearer <token>`, for example `GET localhost:17102/v1/vehicles`.

## Build the image

```
docker build -t drivelink/vehicle-service .
```

The image uses `node:22-alpine`, runs as the user `node`, and listens on port 8080.
