Owner: Identity & Access team

# identity-service

The identity-service signs in customers and agents. It issues the access tokens and the refresh tokens. It keeps the customer records and makes a CRM contact for each customer. The contract for this service is [ARCHITECTURE.md](../../ARCHITECTURE.md) (sections 2, 4, 5 and 7.2).

## What the service does

| Area | Endpoints | Notes |
| --- | --- | --- |
| Public mobile API | `POST /v1/auth/token`, `POST /v1/auth/refresh`, `GET /v1/me` | The bodies match the public contract in [api-platform/contracts/mobile-api/openapi.yaml](../../api-platform/contracts/mobile-api/openapi.yaml). |
| Internal API | `POST`/`GET /internal/customers`, `GET`/`DELETE /internal/customers/{userId}` | See [openapi.yaml](openapi.yaml). |
| Test data hooks | `GET`/`DELETE /internal/test-data/packs/{packId}` | On only when `TEST_DATA_ENABLED=true`. They need `X-Test-Data-Key`. |
| Health | `GET /healthz` | Checks Postgres, Redis and Kafka. |

## Tokens

- The access token is a JWT (HS256, secret `JWT_SECRET`). The claims are `iss=drivelink-identity`, `aud=drivelink`, `sub=<userId>`, `email`, `name`, `role`, `iat`, `exp` (`iat+3600`) and `jti`.
- The refresh token is an opaque value (`rt-` and 43 random characters). Redis db 0 keeps it for 30 days.
- A refresh token is good for one refresh. The refresh call deletes the old token and issues a new pair (rotation).
- A wrong email or password gives `401` with code `INVALID_CREDENTIALS`. An unknown or used refresh token gives `401` with code `TOKEN_EXPIRED`.

## Customers

- `POST /internal/customers` makes the user, then the CRM contact (`POST /crm/v2/contacts`, `externalId=userId`). The service splits `name` at the first space into `firstName` and `lastName`. Then it publishes `CustomerRegistered` on `identity.customer.v1`.
- When the CRM fails, the service deletes the user again and returns `502`. When the event bus fails, the service deletes the CRM contact and the user, and returns `500`. In both cases no customer remains.
- A duplicate email gives `409`. The service stores the email in lower case.
- The body can have a fixed `userId` (for example the baseline user `usr-1001`). Only the test data path may do this: the service accepts `userId` only when the test data hooks are on and `X-Test-Data-Key` is correct. Else it returns `403`.
- `DELETE /internal/customers/{userId}` deletes the CRM contact, the user and the refresh tokens of the user. Then it publishes `CustomerDeleted`. When the CRM fails, the service keeps the user and returns `502`, so that a retry is safe.
- `GET /internal/customers/{userId}` returns `pin` only when the caller sends `X-Caller: vehicle-service`.
- The service stores the PIN as plain text, because vehicle-service must compare it. This is a demo. Do not do this in production.

## Test data hooks

- The service copies `X-Data-Pack-Id` into the `data_pack_id` column and into the event envelope (`dataPackId`).
- `GET /internal/test-data/packs/{packId}` returns `{"packId","service":"identity-service","counts":{"customers":n}}`.
- `DELETE /internal/test-data/packs/{packId}` deletes each customer of the pack, as `DELETE /internal/customers/{userId}` does. It returns `{"packId","service","deleted":{"customers","crmContacts","refreshTokens"}}`. When the CRM fails for a customer, the service keeps that customer and returns `502` with `failures`. Run the teardown again to finish it.

## Settings

| Variable | Default | Use |
| --- | --- | --- |
| `PORT` | `8080` | HTTP port |
| `JWT_SECRET` | `dev-only-change-me` | Signs the access tokens |
| `DATABASE_URL` | `postgres://identity_svc:identity_svc@postgres:5432/identity` | Postgres database `identity` |
| `REDIS_URL` | `redis://redis:6379/0` | Redis db 0 (refresh tokens) |
| `KAFKA_BROKERS` | `kafka:9092` | Event bus, comma-separated |
| `CRM_BASE_URL`, `CRM_API_TOKEN` | `http://upstream-sim:8080`, empty | CRM upstream |
| `CRM_TIMEOUT_MS` | `5000` | Time limit for one CRM call |
| `TEST_DATA_ENABLED`, `TEST_DATA_KEY` | `false`, empty | Test data hooks |
| `BCRYPT_ROUNDS` | `10` | Cost of the password hash |

## Common rules

- The service reads `X-Correlation-Id` (or makes one). It returns the value in the response, sends it to the CRM, and puts it in each event.
- The service sends `X-Scenario` unchanged to the CRM. For example, `crm-unavailable` makes the CRM return `503`.
- The service writes one JSON line per request to stdout: `ts, level, service, correlationId, method, path, status, ms`.
- The service runs the SQL files in [migrations/](migrations/) on each start-up. The files are idempotent.

## Run the tests

```
npm ci
npm test
```

The test `datastores.test.js` uses the dev Postgres (`localhost:55442`) and the dev Redis (`localhost:56379`). It skips when they are not reachable. Set `IT_DATABASE_URL` and `IT_REDIS_URL` to use other data stores. The other tests use in-memory fakes and a fake CRM HTTP server.

## Run the service on your computer

```
DATABASE_URL=postgres://identity_svc:identity_svc@localhost:55442/identity \
REDIS_URL=redis://localhost:56379/0 KAFKA_BROKERS=localhost:59092 \
CRM_BASE_URL=http://localhost:17191 PORT=17101 \
TEST_DATA_ENABLED=true TEST_DATA_KEY=dev-test-data-key npm start
```

## Build the image

```
docker build -t drivelink/identity-service .
```
