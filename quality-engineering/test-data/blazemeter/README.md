# BlazeMeter Test Data for DriveLink

Owner: Quality Engineering. Paths on this page are relative to this folder (`quality-engineering/test-data/blazemeter/`).

## Short answer

BlazeMeter Test Data can make our data packs before a BlazeMeter run and delete them after the run, with no script of ours on the run path. An agent can set it up end to end with the REST API: we did it, and the run used the users of the new packs with 0 errors. The orchestration makes **one pack for each row** (one row = one virtual user), because BlazeMeter cannot split one response into many rows.

Labels: **[M]** = measured on 2026-11-20 on the live API or in a run. **[D]** = from the BlazeMeter docs; not checked. **[I]** = inferred.

| File | Content |
| --- | --- |
| [README.md](README.md) | This page: what Test Data is, the setup, the run, the limits. |
| [glossary.md](glossary.md) | The BlazeMeter Test Data terms and how they map to our terms. |
| [api-reference.md](api-reference.md) | The endpoints, with trimmed request and response shapes and the doc URLs. |
| [bzm_test_data.py](bzm_test_data.py) | The command line tool (Python 3.9+, standard library only) that makes the setup repeatable. |
| [generator-functions.md](generator-functions.md) | All generator functions, seed lists, card issuers and example models, from the live catalog. |
| [specs/](specs/README.md) | Saved OpenAPI files of TDM and the Asset Repository, the raw catalogs, and `refresh.py` to download them again. |
| [mcp-server-notes.md](mcp-server-notes.md) | Input for an MCP server for Test Data in the design of the BlazeMeter MCP server: the design, proposed tools, and the rules to enforce. |

## What BlazeMeter Test Data is

BlazeMeter Test Data is a feature of BlazeMeter performance tests, GUI functional tests and virtual services. It has three parts:

| Part | What it does | Where it lives |
| --- | --- | --- |
| Test data model | Says which parameters a row has and how BlazeMeter makes each value. One model has one or more entities. | In the test (`dependencies.data`), or as a shared asset in the Asset Repository |
| Value sources | Generator functions (`randInt`, `uuidGenerator`, seed lists, dates, credit cards, ...) and CSV data sources (`valueOfCSV("file.csv", "column")`). | Requirements of the entity |
| Test data orchestration | HTTP requests that run before the run ("API requests", publish) and after the run ("clean up requests", unpublish). They can read values from the responses into the rows. | A publish configuration asset, linked from an `apiPublish` target of the entity |

Before each run, BlazeMeter makes the rows, runs the publish requests, and writes each entity to `<entity>.csv` next to the script [M]. After the run, it runs the clean up requests [M].

## How it fits with our data packs and the virtual service datasets

| Item | Our data packs | BlazeMeter Test Data in a test | Virtual service dataset |
| --- | --- | --- | --- |
| Who makes the records in the services | `test-data-service` (through the owner APIs) | `test-data-service`, called by the orchestration | — (the dataset is inside the virtual service) |
| Who knows the ids | The manifest | The entity rows (copied from the manifest) | The service data entity (`vehicles_csv`, `contacts`, ...) |
| Teardown | `DELETE /packs/{packId}` | The same call, as a clean up request | `sv.py reset` |
| Where it runs | Our scripts (`run-load.sh`, pytest) | The BlazeMeter cloud, before and after the run | The BlazeMeter cloud |
| Docs | [../README.md](../README.md) | This page | [../../virtual-services/upstreams/README.md](../../virtual-services/upstreams/README.md) |

BlazeMeter Test Data does not replace the data packs. It replaces the steps of `run-load.sh` that make the pack, make the CSV and delete the pack. Our service still makes the records and keeps them consistent.

The virtual services `drivelink-tsp`, `drivelink-crm` and `drivelink-dms` use the same engine with `kind: "sdm"` models. A test can also attach a virtual service through its model: an entity with a target `{"type": "mock", "serviceId": "MS-<service>-<id>", "serviceName": "<name>"}` (seen in the UI-made test 14762476 [M]; we did not use it).

## Which orchestration model fits, and why

| Model | How it works | Fit for DriveLink |
| --- | --- | --- |
| A. One pack for each row | Each row calls `POST /packs?wait=true` with `customers: 1`, and copies the manifest into the row with JSON pointers. Each row calls `DELETE /packs/{packId}` after the run. | **Used.** Every step is supported. Measured: 2 rows, 2 packs, 0 errors. |
| B. One fleet pack for all rows | Row 0 calls `POST /packs` with `customers: N` once. The other rows take customer *i* of the manifest. | **Not possible.** A `once` request runs in row 0, and its values are not visible in the other rows [M]. A JSON pointer or a regular expression cannot use a variable, so row *i* cannot select `/customers/i` [M]. |
| C. BlazeMeter makes the customers, we publish each one | BlazeMeter generates email, password and PIN, then calls our API for each row. | **Not possible today.** No API that the gateway exposes accepts a customer with given ids. The pack API makes its own ids. |

Model A makes N small packs instead of one big pack. The packs are made in parallel: the two creates of the run started 8 ms apart [M]. One pack with `wait=true` took about 0.6 s [M]. If you need model B, add a small endpoint to `test-data-service` that returns customer *i* of a pack (for example `GET /packs/{id}/customers/{i}`). Then a `once` request makes the pack and each row reads its customer. That is a change in the service, not in BlazeMeter.

## The DriveLink setup

| Item | Value |
| --- | --- |
| Test | `drivelink-gateway-journey-tdo` (id **16078836**), project "DriveLink" 2613758, workspace "Ben T" 2194183, account "BlazeMeter SE Demo" 291446 |
| Main script | `blazemeter-gateway.yaml`, made from [../../performance/gateway/blazemeter-gateway.template.yaml](../../performance/gateway/blazemeter-gateway.template.yaml): https, the tunnel host, port 443, `data_file: packCustomers.csv`, plus `data-sources: [runInfo.csv]` |
| Other files | `customer-journey.jmx` (no change), `pack-settings.csv` (`template,vehiclesPerCustomer,ttlMinutes` = `fleet,1,60`) |
| Load | 2 users, 10 s ramp-up, 60 s hold, `us-east4-a`. Failure criteria copied from test 16078709. |
| Entity `packCustomers` | 2 rows. Columns in this order: `email,password,pin,userId,vin,powertrain,nickname,crmContactId,packId` (filled by the orchestration), `rowNo` and `packLabel` (generator functions), `template,vehiclesPerCustomer,ttlMinutes` (from `pack-settings.csv`). |
| Entity `runInfo` | 1 row, `runId = uuidGenerator()`. The Taurus file lists `runInfo.csv` so that BlazeMeter uses its changed Taurus file (see [Limits and gotchas](#limits-and-gotchas)). |
| Target `drivelinkDataPacks` | `apiPublish`, `baseUrl` = the public gateway URL, private variable `testDataKey` |
| Orchestration asset | `drivelink-packs-test-16078836`: package `c3db9425-ffd2-4973-be04-4e0c5ed04033`, asset `660aa26d-73bb-4a86-a5c5-3c4500d93fee` (type `publish-configuration`) |
| Tests not changed | 16078709 and 16078760 |

The orchestration has two requests for each row:

1. Before the run: `POST ${_env.baseUrl}/qe/test-data/v1/packs?wait=true`, header `X-Test-Data-Key: ${_env.testDataKey}`, body `{"template":"${_data.template}","customers":1,"vehiclesPerCustomer":${_data.vehiclesPerCustomer},"ttlMinutes":${_data.ttlMinutes},"label":"${_data.packLabel}"}`. It copies `/packId`, `/customers/0/email`, `/customers/0/password`, `/customers/0/pin`, `/customers/0/userId`, `/customers/0/crmContactId`, `/customers/0/vehicles/0/vin`, `/customers/0/vehicles/0/powertrain` and `/customers/0/vehicles/0/nickname` into the row.
2. After the run: `DELETE ${_env.baseUrl}/qe/test-data/v1/packs/${_data.packId}`. A `4xx` or `5xx` answer goes on to the next row (`continueIteration`), so that one failed teardown does not stop the others.

The create request has no response action. When the pack call fails, the extraction fails, and BlazeMeter stops the publish and marks the test as failed (measured with the stand-alone publish [M]; not seen in a run).

### Where the test data key is stored

The test data key of `drivelink-vs` is in the test, at `dependencies.data.entities.packCustomers.targets.drivelinkDataPacks.requestConfig.privateVariables.testDataKey`. The publish logs show `##PRIVATE_VARIABLE:testDataKey##` [M]. But `GET /api/v4/tests/16078836` returns the value in clear text [M]. Thus every member of the workspace "Ben T" who can read the test can read the key. The key gives full access to the data packs of this environment. Run `apply` again after the key changes.

## Agentic setup through the API, step by step

The tool [bzm_test_data.py](bzm_test_data.py) does each step. The table shows the raw calls, so that an agent can do the same with any HTTP client. Auth: HTTP Basic with the BlazeMeter API key (`api-key.json` in the repository root, fields `id` and `secret`) on all three hosts. Details: [api-reference.md](api-reference.md).

| Step | Call | Minimal body | Keep from the answer |
| --- | --- | --- | --- |
| 1. Make the test | `POST https://a.blazemeter.com/api/v4/tests` | `{"name", "projectId", "configuration": {"type": "taurus", "scriptType": "taurus", "filename": "blazemeter-gateway.yaml", "plugins": {...}}}` | `result.id` (the test id) |
| 2. Upload the files | `POST /api/v4/tests/{id}/files` (multipart, field `file`), once for each file | the YAML, the JMX, `pack-settings.csv` | — |
| 3. Set the load | `PATCH /api/v4/tests/{id}` | `{"overrideExecutions": [{"executor": "jmeter", "concurrency": 2, "holdFor": "60s", "rampUp": "10s", "locations": {"us-east4-a": 2}, "scenario": "journey"}]}` | — |
| 4. Make the package | `POST https://ar.blazemeter.com/api/v1/workspaces/{ws}/packages` | `{"name", "displayName", "version": "1.0.0", "dependencies": {}}` | `result.id` (package id) |
| 5. Store the orchestration | `POST https://ar.blazemeter.com/api/v1/workspaces/{ws}/assets` | `{"packageId", "name", "displayName", "type": "publish-configuration", "metadata": {}, "data": {"content": "<JSON string: {entity: {create: [...], delete: [...]}}>"}, "dependencies": {}}` | the reference `"<packageId>/<name>"` |
| 6. Put the model in the test | `PATCH /api/v4/tests/{id}` | `{"dependencies": {"data": <model>}}`; the `apiPublish` target has `publishConfigurationName` = the reference of step 5 | — |
| 7. Validate | `POST https://tdm.blazemeter.com/api/v1/workspaces/{ws}/datamodels/validate` | `{"data": {"type": "datamodel", "attributes": {"model": <model>, "context": {"csvs": [{"name": "pack-settings.csv", "location": "<signed link from GET /tests/{id}/files>"}]}}}}` | `result.isValid` |
| 8. Preview the rows | `POST .../testdata/generatefile`, header `Accept: text/csv` | the same body | the CSV (empty columns for the values that the orchestration fills) |
| 9. Dry run, no load | `POST https://tdm.blazemeter.com/api/v1/api-publish/publish` | the rows, the `create` steps, `publishKey`, `requestConfig`, `properties` | `result.responses[].updatedModel` (the filled rows) |
| 10. Teardown of the dry run | the same call | the rows of step 9, with the `delete` steps sent as `create` steps | the pack status in the answer: `DELETED` |
| 11. Run | `POST /api/v4/tests/{id}/start` | — | `result.id` (master id) |
| 12. Check | `GET /api/v4/masters/{id}/files` | — | `result.master.files.tests[].files[]`: `blazedata-api-publish.log`, `blazedata-api-unpublish.log`, `packCustomers.csv` |

The same with the tool:

```sh
cd quality-engineering/test-data/blazemeter
python3 bzm_test_data.py create-test --name drivelink-gateway-journey-tdo --users 2 --hold 1m --ramp 10s --location us-east4-a
python3 bzm_test_data.py apply   --test 16078836 --users 2     # steps 4-6; reads the key with platform/bin/env key
python3 bzm_test_data.py show    --test 16078836               # the model and the orchestration, private values masked
python3 bzm_test_data.py preview --test 16078836               # steps 7-8
python3 bzm_test_data.py dry-run --test 16078836 --rows 2      # steps 9-10: makes 2 packs, prints the rows, deletes them
python3 bzm_test_data.py run     --test 16078836               # step 11, waits for the end, prints the per-label numbers
python3 bzm_test_data.py check   --master <masterId>           # step 12 and the pack status now
python3 bzm_test_data.py upload  --test 16078836               # after a new tunnel host: upload the files again
python3 bzm_test_data.py remove  --test 16078836 [--delete-test]
```

The tool never prints the BlazeMeter key, the test data key or a pack password. `remove` was not run (the setup is still in place).

## How to run and check

Before a run:

1. Make sure that the environment `drivelink-vs` runs and that the tunnel is up: `platform/bin/env expose --name drivelink-vs`. A new tunnel has a new host. Then run `upload` and `apply` again (the host is in the Taurus file and in the target `baseUrl`).
2. Run `preview` and `dry-run --rows 2`. The dry run must show `HTTP [201]` for each row and `pack status DELETED` for each teardown.
3. Run `run --test 16078836`.

After the run, run `check --master <id>`. Expect:

| Check | Expected |
| --- | --- |
| `blazedata-api-publish.log` | N rows, response codes `201` |
| `packCustomers.csv` | N rows, the nine JMX columns first |
| Labels | `Sign in` with 0 errors, `ALL` with 0 errors |
| `blazedata-api-unpublish.log` | N rows, response codes `200` |
| Each pack | `DELETED`, with a teardown time after the end of the run |

## The measured runs

Both runs: test 16078836, 2 users, 10 s ramp-up, 60 s hold, `us-east4-a`, environment `drivelink-vs` behind the Cloudflare quick tunnel.

| Run | Master | Result | Why |
| --- | --- | --- | --- |
| 1 | 84022589 | `error`, no samples | The publish made 2 packs (`201`, `201`) and BlazeMeter wrote `packCustomers.csv`. But the engine did not get the file: JMeter logged "File packCustomers.csv must exist and be readable" 187,918 times (a 370 MB log). The unpublish deleted both packs. |
| 2 | 84022782 | `pass`, 159 samples, 0 errors | The Taurus file also listed `runInfo.csv` in `data-sources`. Then the engine got the changed Taurus file and the CSV files. |

Run 2 in detail [M]:

| Step | Time (UTC) | Evidence |
| --- | --- | --- |
| Master created | 03:06:17 | `created` 1795230377 |
| Publish: 2 packs `pk-bh8f2p`, `pk-rg3edp`, `201` each | 03:06:28.350 and 03:06:28.358 | `blazedata-api-publish.log`, pack `createdAt` |
| Engine starts JMeter | 03:07:58 (thread 1), 03:08:03 (thread 2) | `jmeter.log` |
| Load ends | 03:09:11 | `jmeter.log` |
| Run ended | 03:11:14 | `ended` 1795230674 |
| Unpublish: `DELETE`, `200` each, packs `DELETED` | 03:11:24 | `blazedata-api-unpublish.log`, pack `teardown.at` |

| Label | Samples | Errors | Average (ms) | p95 (ms) |
| --- | --- | --- | --- | --- |
| Sign in (transaction) | 2 | 0 | 819 | 1,131 |
| `POST /v1/auth/token` | 2 | 0 | 518 | 721 |
| `GET /v1/vehicles/{vin}/status` | 22 | 0 | 255 | 386 |
| Remote command (transaction) | 4 | 0 | 989 | 1,033 |
| ALL | 159 | 0 | 198 | 503 |

Each thread used a different pack user [M]: the teardown of each pack deleted 1 refresh token (one sign-in) and 2 commands. The JMX also asserts that `userId` and the VIN of `/v1/me` and `/v1/vehicles` match the CSV row; those assertions passed. The orchestration added about 15 s before the engines start (the status went from `CONFIGURING_DEPENDENCIES` to `BOOT_STARTING` in one 15 s poll) [M].

Other packs made during the research, all `DELETED` [M]: `pk-683skm` (first probe), `pk-rfeyu4` and `pk-7x8bz2` (dry run), `pk-thmzs6` and `pk-3vdg4c` (run 1).

## What Test Data can do and cannot do here

| Feature | Status | Evidence |
| --- | --- | --- |
| Model in a test, set by the API | Works | [M] `PATCH /tests/{id}` with `dependencies.data` |
| Generator functions (`sequenceGenerator`, `uuidGenerator`, string concatenation) | Works | [M] preview and run |
| CSV data source (`valueOfCSV` on an uploaded test file) | Works | [M] preview and run |
| Validate and preview with no load | Works | [M] `validate`, `generate`, `generatefile` |
| Dry run of the orchestration with no test | Works for the create steps | [M] `api-publish/publish` |
| Orchestration before the run, values into the rows | Works | [M] run 2 |
| Clean up requests after the run | Works, also after a failed run | [M] runs 1 and 2 |
| Requests from the BlazeMeter cloud | Works; the calls come from US East (`cf-ray` `IAD`) | [M] |
| Requests from a private location | Not tested. The location "bzm-usage-audit-kind" has only the `performance` functionality; "Data Orchestration" must be turned on in the UI. | [M] `GET /private-locations`, [D] |
| One response split into many rows | Not possible | [M] |
| Variables in a JSON pointer or a regular expression | Not possible | [M] |
| Stand-alone unpublish | No endpoint (`404`); send the delete steps as create steps | [M] |
| Secret storage | Masked in logs, clear in the test JSON | [M] |
| UI-only (no documented API) | Data variants editor, "Suggest Data", Data Profiler and AI functions (`anySeedlist`, `similarValues`, Enterprise plans only), Extend CSV, "Show Test Data" in the report, the Publish button and its Publish Log, the private location toggle | [D]; the model fields of variants (`dataSets`) are visible in the API [M] |

## Limits and gotchas

1. **A Taurus main script must have its own `data-sources` entry.** With no entry, BlazeMeter writes the changed Taurus file and the entity CSV into the master folder `files/tests/<testId>`, but the engine reads the test copy in `tests/<testId>`. The engine then has the old Taurus file and no CSV (run 1) [M]. With one entry (here `runInfo.csv`), the engine config says `hasDataSources: true` and the engine uses the changed file (run 2) [M]. Do not list `packCustomers.csv` there yourself: BlazeMeter adds it [M].
2. BlazeMeter adds `packCustomers.csv` to `data-sources`, but Taurus did not add a second CSV reader to the JMX: `modified_customer-journey.jmx` has one CSV Data Set [M]. The JMX reads the file with its own CSV Data Set (`data_file=packCustomers.csv`).
3. **The column order is the key order of `requirements`** [M]. The JMX reads the columns by position (`ignoreFirstLine=true`, fixed `variableNames`). Keep the nine JMX columns first. `columnMapping` did not change the order [M].
4. A requirement must not be empty. Use `'""'` for a value that the orchestration fills [M].
5. `runOption: "once"` runs only in row 0, and its values stay in row 0 [M].
6. A request with an extraction that fails and no response action stops the publish and marks the test as failed [M, stand-alone]. Response action names that work: `continueIteration`, `excludeDataRow`, `waitAndRepeat` [M]. Unknown names are accepted and do nothing [M].
7. The publish log in the master files has the full manifest, with the pack passwords [M]. So has `packCustomers.csv` (by design). Anyone who can open the report can read them. The users exist only for the life of the pack.
8. The private variable is in clear text in `GET /tests/{id}` [M]. See [Where the test data key is stored](#where-the-test-data-key-is-stored).
9. An asset `PUT` with `"dependencies": {}` fails with `500 newDependencies.forEach is not a function`. Leave the field out [M].
10. The Asset Repository list has a `limit` of 200 or less [M].
11. The row limit of this account is 10,000 rows for each generate call (`billingLimits.total`) [M]. The `fleet` template allows 500 customers in one pack, but model A uses 1 customer per pack.
12. The engines ran JMeter 5.5. The copied configuration of test 16078709 has `plugins.jmeter.version: "stable"` (5.5) while `designatedJmeterVersions` is 5.6.3 [M]. The JMX worked on 5.5.
13. The tunnel host is in two places: the Taurus file and the target `baseUrl`. A new tunnel needs `upload` and `apply` [I: the run fails otherwise].
14. With more than one engine, each engine gets the same CSV unless "Split CSV" is on [D]. Not tested.
15. Model A makes N `POST` calls. `requestConfig.concurency.maxParallel` (spelled so) should limit the parallel calls [D]. Not tested.

## Open issues

1. Model B (one pack for all rows) needs a per-customer endpoint in `test-data-service`. Decide if we want it.
2. The private location path is not tested. It needs the "Data Orchestration" toggle on the location "bzm-usage-audit-kind" and `privateLocation` (`harborId`, `shipId`) in the target.
3. The names of the actions "Stop Publishing" and "Stop Publishing & Test" are not known.
4. Limit 1 (the `data-sources` entry) looks like a BlazeMeter defect. Report it to BlazeMeter support with masters 84022589 and 84022782 as evidence.
5. The test data key in the test JSON is readable by the workspace members. A key that is only for BlazeMeter would limit the damage.
