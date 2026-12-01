# DriveLink end-to-end data-flow tests

Owner: Quality Engineering. Paths on this page are relative to this folder (`quality-engineering/e2e/`).

These tests follow one piece of data through several systems. An action in one system must show in another system. The tests use the public API (`/v1`, the "app"), the Care Console API (`/care/api`, the "agent") and test-data-service (`/qe/test-data`). All calls go through the gateway. Only the vehicle audit check calls a service directly.

## What the tests cover

| Test | Flow | Data path |
| --- | --- | --- |
| `test_customer_to_agent.py::test_customer_unlock_is_visible_to_the_agent` | (a) The customer unlocks the car in the app. The agent sees `locked=false` and the `DOOR_UNLOCKED` alert in Customer 360. The alert id is the same as in the app. | app → vehicle-service → TSP stand-in; `CommandCompleted` event → notification-service; care-bff reads both. |
| `test_customer_to_agent.py::test_customer_unlock_is_in_the_vehicle_audit` | (a) The command is in the vehicle-service command audit, with type `UNLOCK`, status `SUCCEEDED` and the customer as actor. | vehicle-service `GET /internal/vehicles/{vin}/commands` |
| `test_agent_to_customer.py` | (b) The agent books a service in the Care Console API. The customer gets the `SERVICE_DUE` alert "Service appointment confirmed" with the date and the dealer. The maintenance answer matches its schema. Customer 360 shows the booking with channel `CARE`. | care-bff → aftersales-service → DMS stand-in (SOAP); `ServiceRequestConfirmed` → notification-service. |
| `test_teardown.py` | (c) After `DELETE /packs/{id}`, the consistency check shows 0 records in each service. The customer cannot sign in (`401 INVALID_CREDENTIALS`). The car gives `404`. The agent cannot find the customer. | test-data-service → test data hooks of each service. |
| `test_pack_isolation.py` | (d) Two packs, made at the same time, run the same journey at the same time. Each customer sees only the own VINs and alerts. A VIN of the other pack gives `404`. The agent search finds only the right customer. | all |

## Data pack lifecycle

- One `agent` pack per pytest process. The `care` fixture signs in with its AGENT user (`POST /care/api/session`) and keeps the session cookie.
- One new `ev-owner` pack per test. The fixture deletes it after the test, also when the test fails.
- The teardown test deletes its own pack and checks the result. If an assertion fails before the delete, the test still deletes the pack.
- The isolation test makes two packs in parallel and deletes both.
- Each pack has a TTL (`PACK_TTL_MINUTES`, default 60) as a safety net.

## Settings

The tests use the settings of the API tests (see [../api-tests/README.md](../api-tests/README.md#settings)): `GATEWAY_URL`, `TEST_DATA_KEY`, `PACK_TIMEOUT_S`, `PACK_TTL_MINUTES`, `KEEP_PACKS`. These are added:

| Variable | Default | Meaning |
| --- | --- | --- |
| `E2E_EVENT_TIMEOUT_S` | `10` | Time to wait for data that comes from an event (alerts, Customer 360). |
| `VEHICLE_SERVICE_URL` | not set | The direct URL of vehicle-service, for the audit test. The gateway does not route `/internal`. Use `http://vehicle-service:8080` when the tests run in the environment network, or the port of the debug overlay `compose.debug.yml`. When it is not set, the audit test is skipped. |
| `SERVICE_URLS` | not set | Optional. A JSON map of service name to direct URL, for example `{"identity":"http://identity-service:8080"}`. The teardown test uses it only when the consistency check of a deleted pack does not answer `200`. |

## Run

Use Python 3.12. Start an environment first.

```sh
cd quality-engineering/e2e
python3.12 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
pytest                                  # all flows
pytest -n 2 --junitxml=results/e2e.xml  # parallel, with a JUnit report
```

Run the audit test from inside the environment network (example for the environment `drivelink`):

```sh
docker run --rm --network drivelink_default -v "$PWD/..:/qe" -w /qe/e2e \
  -e GATEWAY_URL=http://gateway:8000 -e VEHICLE_SERVICE_URL=http://vehicle-service:8080 \
  python:3.12 sh -c "pip install -q -r requirements.txt && pytest -m audit"
```

The network name and the gateway port inside the network depend on the Platform Engineering compose files. Check them with `docker network ls` and `platform/README.md`.

## Assumptions about other teams' APIs

ARCHITECTURE.md names the Care Console endpoints, but not the exact body of Customer 360. The accessors in `care.py` expect:

- `vehicles`: a list. Each item has `vin`, a live `status` (or `liveStatus`) and `serviceRequests`.
- `alerts`: a list in the same shape as the public alerts, with `vin`.
- The search answer is a list, or an object with `customers`, `results` or `items`.
- A failed part is `{"error": "..."}`. The test then fails with that message.

If care-bff uses other names, change only `care.py`.
