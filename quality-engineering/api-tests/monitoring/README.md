# BlazeMeter API Monitoring: gateway tests

Owner: Quality Engineering. Paths on this page are relative to this folder (`quality-engineering/api-tests/monitoring/`).

Two API Monitoring tests watch the public gateway of one environment. The JSON files in `tests/` are the source of truth. `sync.py` makes a bucket match the files. Do not edit the tests in the BlazeMeter UI: the next sync removes the change.

These tests are different from the bucket "DriveLink" of [../ci/api_monitoring.py](../ci/api_monitoring.py). That bucket tests the mobile-api virtual service. These tests use the real services behind the gateway, with a new data pack for each run.

## The tests

| Test | File | Steps | Schedule |
| --- | --- | --- | --- |
| Gateway health | `tests/gateway-health.json` | `GET /v1/health` is `200`, `status=UP`, in less than 2 s, with an `X-Correlation-Id`. `GET /v1/me` with no token is a `401` problem. | every 5 min |
| DriveLink journey (gateway) | `tests/drivelink-journey.json` | See the next table. | every 15 min |

Steps of "DriveLink journey (gateway)":

| # | Step | Assertions | Variables |
| --- | --- | --- | --- |
| 1 | `POST /qe/test-data/v1/packs?wait=true`, template `ev-owner`, TTL 30 min, header `X-Test-Data-Key: {{testDataKey}}` | `201`, `status=READY` | `packId`, `email`, `password`, `pin`, `userId`, `vin` from `customers[0]` |
| 2 | `POST /v1/auth/token` | `200`, `accessToken` not empty | `accessToken` |
| 3 | `GET /v1/vehicles` | `200`, `[0].vin={{vin}}` | — |
| 4 | `GET /v1/vehicles/{{vin}}/status` | `200`, the VIN, `connectivity=ONLINE`, less than 1.5 s | — |
| 5 | `POST /v1/vehicles/{{vin}}/commands` UNLOCK with `{{pin}}` | `202`, `type=UNLOCK` | `unlockCommandId` |
| 6–13 | 4 × (pause 2 s, `GET /v1/commands/{{unlockCommandId}}`) | `200`; the 4th poll is `SUCCEEDED` | — |
| 14 | `GET /v1/vehicles/{{vin}}/status` | `locked=false` | — |
| 15–24 | LOCK, 4 polls, status | the same; then `locked=true` | `lockCommandId` |
| 25 | `DELETE /qe/test-data/v1/packs/{{packId}}` | status less than 300 | — |

The TSP stand-in answers `PENDING` for polls 1 and 2 and `SUCCEEDED` from poll 3 (ARCHITECTURE.md section 7.1). Four polls give one poll of margin. API Monitoring runs every step also after a failed assertion, so step 25 deletes the pack after a failure too. If a run stops before step 25, the pack TTL (30 min) removes the pack.

The JSON paths in step 1 follow the manifest of test-data-service: `customers[0].email`, `customers[0].vehicles[0].vin`.

## Schedule plan

| Test | Interval | Packs per day | Why |
| --- | --- | --- | --- |
| Gateway health | 5 min | 0 | A cheap check. It finds an outage of the gateway or the tunnel quickly. |
| DriveLink journey (gateway) | 15 min | 96 | Each run makes and deletes its own pack. Thus a run never sees the data of another run or of a person who uses the environment. |

Each test has its own (local) environment `gateway` with these variables:

| Variable | From | Secret |
| --- | --- | --- |
| `gatewayUrl` | `GATEWAY_PUBLIC_URL` at sync time | no |
| `testDataKey` | `TEST_DATA_KEY` at sync time (journey only) | yes |

API Monitoring runs in the BlazeMeter cloud. Thus the gateway must have a public URL: start the tunnel with `platform/bin/env expose`, then sync with that URL. Run the sync again when the tunnel URL changes. Bucket members can read the environment variables in the UI. Use a test data key that is only for this environment.

## Sync with the REST API (`sync.py`)

`sync.py` uses the Python standard library only.

```sh
cd quality-engineering/api-tests/monitoring
python3 sync.py                                    # dry run: shows the plan, changes nothing
export BZM_APITEST_BUCKET=<bucket key>
export GATEWAY_PUBLIC_URL=https://<tunnel host>
export TEST_DATA_KEY=<key of that environment>
python3 sync.py --apply                            # creates or updates both tests and the schedules
python3 sync.py --apply --only "Gateway health" --no-schedules
```

The token comes from `BZM_APITEST_TOKEN`, or from the file `api-testing-token.txt` at the repository root (gitignored). The script never prints the token, the test data key or a response body.

For each test, `sync.py --apply` does these steps:

1. Find the test by name (`GET /buckets/{bucket}/tests`). If it is absent, make it (`POST /buckets/{bucket}/tests`).
2. Set the name and the description (`PUT /buckets/{bucket}/tests/{id}`).
3. Remove all steps, then add the steps of the file in order (`DELETE` and `POST /buckets/{bucket}/tests/{id}/steps`).
4. Set the variables on the test environment `gateway`, or on the default environment (`PUT /buckets/{bucket}/tests/{id}/environments/{envId}`).
5. Remove the schedules with a note that starts with `sync.py:` and that are not in the file. Add the missing ones (`/schedules`).

Status: the request shapes come from the public Runscope API documentation. Nobody has run `--apply` yet. Run it first against a scratch bucket and check the result in the UI.

## Fallback: build the tests with the PAG MCP server

Use this runbook when the REST sync is not possible. The server is `blazemeter-apitest`. Call each tool through `pag__execute`. `<B>` is the bucket key; `<T>` is the test id that step 1 returns.

1. `blazemeter_apitest_tests` `create` `{"bucket_key": "<B>", "test_name": "DriveLink journey (gateway)"}`. Keep the test id `<T>`.
2. `blazemeter_apitest_environments` `list` `{"bucket_key": "<B>", "test_id": "<T>"}`. Keep the id `<E>` of the default environment.
3. `blazemeter_apitest_environments` `modify` `{"bucket_key": "<B>", "test_id": "<T>", "environment_id": "<E>", "name": "gateway", "initial_variables": {"gatewayUrl": "<public URL>", "testDataKey": "<key>"}}`.
4. For each step of `tests/drivelink-journey.json`, in order:
   - `step_type` `pause`: `blazemeter_apitest_steps` `add_pause_step` `{"bucket_key": "<B>", "test_id": "<T>", "duration": 2}`.
   - `step_type` `request`: `blazemeter_apitest_steps` `add_request_step` `{"bucket_key": "<B>", "test_id": "<T>", "method": ..., "url": ..., "headers": {...}, "note": ...}`. Keep the step id `<S>`. Then:
     - with a body: `add_body_to_step` `{"bucket_key", "test_id", "step_id": "<S>", "body_type": "json", "body_content": <body>}`;
     - for each assertion: `add_assertion_to_step` `{"bucket_key", "test_id", "step_id": "<S>", "assertion_source": <source>, "assertion_comparison": <comparison>, "assertion_property": <property>, "assertion_value": <value>}`;
     - for each variable: `add_variable_to_step` `{"bucket_key", "test_id", "step_id": "<S>", "variable_name": <name>, "variable_source": <source>, "variable_property": <property>}`.
5. `blazemeter_apitest_schedules` `create` `{"bucket_key": "<B>", "test_id": "<T>", "environment_id": "<E>", "interval": "15m"}`.
6. Do steps 1 to 5 for `tests/gateway-health.json` with the interval `5m`.

Names of the comparisons: the JSON files use the REST names. The MCP tool uses `equals` where the REST API uses `equal`. The other names in the files (`equal_number`, `not_empty`, `contains`, `is_less_than`) are the same in both.

The MCP server also has `add_conditional_loop_step`. A loop can replace the fixed 4 polls later. The REST format of a loop step is not documented here yet.

## Run the tests

- From the BlazeMeter UI: open the test, then "Run now".
- From a pipeline: copy the trigger URL of the bucket and run [../ci/api_monitoring.py](../ci/api_monitoring.py) with `BZM_APITEST_TRIGGER_URL` and `BZM_APITEST_TOKEN`. The script reports each test of the bucket.
