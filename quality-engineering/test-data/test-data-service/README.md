Owner: Quality Engineering

# test-data-service

The test-data-service makes data packs: sets of related test records in all data stores and upstreams, with one id. The contract is [ARCHITECTURE.md section 6](../../../ARCHITECTURE.md#6-test-data-management). The guide for test teams is [../README.md](../README.md). The API is in [openapi.yaml](openapi.yaml).

The gateway serves the API under `/qe/test-data`. It forwards the full path. Thus the service mounts the API at `/qe/test-data/v1/...`. It also accepts `/v1/...`.

## How it works

| Part | File | Job |
| --- | --- | --- |
| Id rules | [app/ids.py](app/ids.py) | Pack id, email, password, PIN, VIN. |
| Templates | [app/templates.py](app/templates.py) | Validation, defaults, realistic customer and vehicle data, expected counts. |
| Baseline | [app/baseline.py](app/baseline.py), [app/data/](app/data/) | The fixed baseline pack. The JSON files are copies of the public contract examples. |
| Owner calls | [app/owners.py](app/owners.py) | Internal APIs of identity, vehicle, notification; test data hooks of all five services. Retries on `502`, `503`, `504` and on network errors. |
| Provisioner | [app/provisioner.py](app/provisioner.py) | Steps 2 to 5, consistency check, teardown, expiry, baseline loop. |
| Store | [app/store.py](app/store.py), [migrations/](migrations/) | Packs and manifests in Postgres `tdm`. |
| API | [app/main.py](app/main.py) | Routes, key check, problem bodies, JSON request log. |

Steps for one pack:

1. Make the ids and the records (in memory). Store the pack as `PROVISIONING`. Answer `202`.
2. `POST /internal/customers` on identity for each customer. Identity makes the CRM contact.
3. `POST /internal/vehicles` on vehicle for each car. Vehicle enrolls it at the TSP and makes the trips.
4. Poll `GET /internal/test-data/packs/{packId}` on all five services. The pack is `READY` when charging has one charge setting for each EV, aftersales has one maintenance record for each car, and notification answers (at least the seeded alerts).
5. On an error: set `FAILED`, keep the error, run the teardown.

Each call to an owner service sends `X-Test-Data-Key`, `X-Data-Pack-Id`, `X-Caller: test-data-service` and `X-Correlation-Id` (the id of the create request).

Steps 2 and 3 run with bounded parallelism: at most `TDM_PARALLELISM` (8) calls for each pack, and at most `TDM_GLOBAL_PARALLELISM` (32) calls for all packs together.

The teardown calls `DELETE /internal/test-data/packs/{packId}` on notification, aftersales, charging, vehicle and identity, in this order (the reverse of provisioning). A `404` counts as "nothing to delete". When a service fails, the pack stays `DELETING` and the background job tries again.

The background job runs every `TDM_EXPIRY_INTERVAL_S` seconds. It expires `READY` packs after `ttlMinutes`, and it repeats teardowns that did not complete.

### Count names

The owner services choose the entity names in `counts`. The consistency check accepts common names, for example `chargeSettings` or `charge_settings`, `maintenance` or `maintenanceRecords`, `customers` or `users`. When a service returns one count only, the check uses it.

### Baseline pack

On start-up, the service waits for Postgres. Then it checks the baseline pack. When the record is absent, not `READY`, or identity has no baseline user, it deletes the old baseline data in all services and makes the pack again. It retries until the services answer (back-off up to `TDM_BASELINE_RETRY_MAX_S`). It does not crash. `POST /qe/test-data/v1/baseline` makes the pack again.

For the fixed user id, the service sends `userId: "usr-1001"` in the body of `POST /internal/customers`. Identity must accept this field from test-data-service. The service logs a `WARN` when identity returns another id.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8080` | Listen port. |
| `DATABASE_URL` | `postgres://tdm_svc:tdm_svc@postgres:5432/tdm` | Postgres `tdm`. |
| `TEST_DATA_ENABLED` | `true` | When not `true`, every API call returns `403`. |
| `TEST_DATA_KEY` | `dev-test-data-key` | Required in `X-Test-Data-Key` (incoming), and sent to the owner services. |
| `GATEWAY_PUBLIC_URL` | `http://localhost:8000` | `gatewayUrl` in the manifest. |
| `IDENTITY_URL`, `VEHICLE_URL`, `CHARGING_URL`, `AFTERSALES_URL`, `NOTIFICATION_URL` | `http://<name>-service:8080` | Owner services. |
| `TDM_PARALLELISM`, `TDM_GLOBAL_PARALLELISM` | `8`, `32` | Concurrent owner calls per pack and in total. |
| `TDM_WAIT_TIMEOUT_S` | `60` | Timeout of `?wait=true` and of `POST /baseline`. |
| `TDM_CONSISTENCY_TIMEOUT_S` | `45` | Time for the event consumers (plus 0.05 s per vehicle). Then the pack is `FAILED`. |
| `TDM_EXPIRY_INTERVAL_S` | `60` | Background job interval. |
| `TDM_MAX_CUSTOMERS` | `500` | Upper limit for `customers`. |
| `TDM_BASELINE_ENABLED` | `true` | Make the baseline pack on start-up. |
| `LOG_LEVEL` | `INFO` | `DEBUG` also logs each owner call. |

## Run and test

```sh
uv venv --python 3.12 .venv && uv pip install --python .venv/bin/python -r requirements-dev.txt
.venv/bin/pytest -q
```

The tests are:

- `tests/test_rules.py`: unit tests for the id rules, the templates, the baseline plan, the CSV and the OpenAPI file.
- `tests/test_component.py`: the whole service in process, with fake owner services ([tests/fakes.py](tests/fakes.py)) through an in-process HTTP transport.
- `tests/test_postgres_store.py`: the Postgres store. It runs when Postgres answers at `TDM_TEST_DATABASE_URL` (default `localhost:55442`), else it is skipped.

To run the service locally against the fake owner services:

```sh
.venv/bin/python -m tests.fakes &        # ports 17591-17595
DATABASE_URL=postgres://tdm_svc:tdm_svc@localhost:55442/tdm \
IDENTITY_URL=http://127.0.0.1:17591 VEHICLE_URL=http://127.0.0.1:17592 CHARGING_URL=http://127.0.0.1:17593 \
AFTERSALES_URL=http://127.0.0.1:17594 NOTIFICATION_URL=http://127.0.0.1:17595 \
.venv/bin/uvicorn app.main:app --port 17107
docker build -t drivelink/test-data-service .
```

## Limits

- Run one instance. On start-up the service sets packs that are still `PROVISIONING` to `FAILED`, because their task stopped with the old process.
- The pack id alphabet has no `q`. The reason: the VIN contains the pack characters in upper case, and the public `Vin` schema does not allow `Q`.
