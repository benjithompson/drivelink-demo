# DriveLink API tests

Owner: Quality Engineering. Paths on this page are relative to this folder (`quality-engineering/api-tests/`).

The API tests send requests to the public mobile API (`/v1`) through the gateway of one environment. Each response body must match its schema in the contract [api-platform/contracts/mobile-api/openapi.yaml](../../api-platform/contracts/mobile-api/openapi.yaml). The tests read the schemas from that file at run time. Thus a contract change goes into the tests with no copy step.

The tests make their own data packs. They do not use the baseline pack. Several runs can use the same environment at the same time.

## Contents

| Path | Content |
| --- | --- |
| `tests/` | The pytest tests. |
| `conftest.py` | The fixtures: the data packs, the signed-in clients, the contract. |
| `testkit/` | Shared helpers: gateway client, test-data-service client, contract validator, polling. The end-to-end tests ([../e2e/](../e2e/)) use them too. |
| `monitoring/` | The BlazeMeter API Monitoring tests of the gateway and the script that loads them into a bucket. See [monitoring/README.md](monitoring/README.md). |
| `ci/api_monitoring.py` | The pipeline step that runs an API Monitoring bucket and waits for the result. |

## What the tests cover

| File | What it checks |
| --- | --- |
| `test_contract_selfcheck.py` | Each contract example passes the validator. The raw bad payload fails. Needs no environment. |
| `test_testkit_offline.py` | The manifest reader. Needs no environment. |
| `test_health_and_correlation.py` | `GET /v1/health` is `UP`. The gateway and the services echo `X-Correlation-Id` in the header and in the problem body. |
| `test_auth.py` | Sign-in with the pack password (200). A bad password gives `401 INVALID_CREDENTIALS`. The refresh token gives a working access token. The gateway rejects a missing or bad token with `401`. |
| `test_account_and_vehicles.py` | `GET /v1/me` matches the manifest. `GET /v1/vehicles` gives the manifest VINs. Status, location, trips, climate presets and maintenance of both cars match their schemas. The EV has charge settings (seed 80 % / 90 %). The ICE car gives `404 NOT_FOUND`. |
| `test_access_control.py` | A VIN of another customer (a second pack) gives `404 NOT_FOUND` for each read, for a command, a charge update and a service request. An unknown VIN or command gives `404`. |
| `test_commands.py` | A wrong PIN gives `403 INVALID_PIN` and does not change the car. UNLOCK with the right PIN gives `202`. The poll ends `SUCCEEDED`. Then the status shows `locked=false`. LOCK then gives `locked=true`. The poll sees `PENDING` twice before `SUCCEEDED`. |
| `test_scenarios.py` | `X-Scenario` goes through the gateway and the service to the upstream stand-in: `vehicle-offline` gives `409 VEHICLE_OFFLINE` and `connectivity=OFFLINE`; `command-fails` ends `FAILED` with reason `DOOR_OPEN`; `dms-no-slots` gives a `DECLINED` service request. |
| `test_charging_and_service.py` | A charge limit update persists: the next GET shows the new values. Values out of range give `400 INVALID_REQUEST`. A service request is `CONFIRMED`. A request with no date gives `400`. |
| `test_alerts.py` | After an UNLOCK, a `DOOR_UNLOCKED` alert comes (the test polls for up to 10 s). Mark read gives `204`, then `read=true`. A failed command gives a `DOOR_OPEN` alert. A confirmed service request gives a `SERVICE_DUE` alert. A customer cannot mark the alert of another customer. |
| `test_rate_limit.py` | Opt-in. A burst of requests gets `429 RATE_LIMITED` with `Retry-After`. |

## Markers

| Marker | Meaning |
| --- | --- |
| `slow` | The test waits for commands, events or the upstream stand-ins. Each test takes some seconds. |
| `scenario` | The test sends `X-Scenario`. |
| `offline` | The test needs no environment. |
| `rate_limit` | The test sends a burst. It runs only when `RATE_LIMIT_BURST` is set. |

## Data pack lifecycle

1. The first test that needs data makes a pack: `POST {GATEWAY_URL}/qe/test-data/v1/packs?wait=true` with the template `two-car-household` (one customer, one EV, one ICE car, 5 trips per car). The access tests also make an `ev-owner` pack for a second customer.
2. The answer is `201` with the manifest when the pack is `READY`. On `504` (more than 60 s) the fixture polls `GET /packs/{packId}` until `READY`.
3. All tests of the pytest process use the pack.
4. At the end of the session, the fixture sends `DELETE /qe/test-data/v1/packs/{packId}`. It does this also when a test fails or when you stop the run with Ctrl-C.
5. Each pack has a TTL (`PACK_TTL_MINUTES`, default 60). The TTL removes a pack when the teardown cannot run, for example after a crash.

Each pytest-xdist worker is a separate pytest process. Thus each worker makes and deletes its own packs. The tests that change a car (commands, charge limits) put the car back, so the order of the tests does not matter.

The pack label is `qe-api-tests <run>/<worker> <purpose>`. `<run>` is `GITHUB_RUN_ID`, `CI_PIPELINE_ID` or the host name. Use the label to find a pack in `GET /qe/test-data/v1/packs`.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `GATEWAY_URL` | `http://localhost:8000` | The gateway of the environment. |
| `TEST_DATA_KEY` | `dev-test-data-key` | The `X-Test-Data-Key` of the environment. The default is the value of a local environment (ARCHITECTURE.md section 8). |
| `CONTRACT_PATH` | the contract in this repository | Another `openapi.yaml`. |
| `PACK_TIMEOUT_S` | `90` | Time to wait for `READY`. |
| `PACK_TTL_MINUTES` | `60` | The TTL of the packs. |
| `KEEP_PACKS` | not set | `1` keeps the packs after the run, for diagnosis. |
| `REQUEST_TIMEOUT_S` | `20` | Timeout of one request. |
| `RATE_LIMIT_BURST` | not set | The number of requests of the rate-limit probe. |

## Run locally

Use Python 3.12. Start an environment first (see [platform/README.md](../../platform/README.md)).

```sh
cd quality-engineering/api-tests
python3.12 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt

pytest -m offline                     # no environment needed
pytest                                # all tests, one process
pytest -n 4                           # 4 workers, 4 sets of packs
pytest -m "not slow"                  # quick run
pytest --junitxml=results/junit.xml   # JUnit XML for a CI report
```

Use another environment:

```sh
GATEWAY_URL=http://localhost:8100 TEST_DATA_KEY=... pytest -n 4
```

## Run in CI

The CI job needs a running environment that it can reach, and the test data key as a secret.

```yaml
- uses: actions/setup-python@v5
  with: {python-version: "3.12"}
- run: pip install -r quality-engineering/api-tests/requirements.txt
- run: pytest -n 4 --junitxml=results/api-tests.xml
  working-directory: quality-engineering/api-tests
  env:
    GATEWAY_URL: ${{ vars.GATEWAY_URL }}
    TEST_DATA_KEY: ${{ secrets.TEST_DATA_KEY }}
```

Publish `results/api-tests.xml` with a JUnit report action. The workflows in `.github/workflows/` do not run this suite yet.

## Rules for new tests

- Get data from a pack fixture. Never use the baseline pack or a fixed id.
- Validate each body with `contract.validate_response("<operationId>", resp)`. Use `assert_problem(resp, status, code)` for an error.
- Put the state back when a test changes it, or use a new pack.
- Poll for event-driven data with `wait_for(...)`. Do not use a fixed sleep.
- Mark a test that waits with `@pytest.mark.slow`.
