# Upstream virtual services: TSP, CRM, DMS

Owner: Quality Engineering.

This folder has the three BlazeMeter virtual services that stand in for the upstreams in mode `virtual`: `drivelink-tsp`, `drivelink-crm` and `drivelink-dms`. They implement the contracts of [ARCHITECTURE.md](../../../ARCHITECTURE.md) section 7. The local stand-in `upstream-sim` ([../upstream-sim/](../upstream-sim/)) implements the same contracts. The conformance suite in [conformance/](conformance/) checks both.

Paths on this page are relative to this folder. Run the commands from this folder.

## Short answer

The TSP and CRM virtual services keep state for records that a data pack makes at run time. A `STORE_OBJECT` action adds a row to the service data. A transaction with the URL matcher `equals_url` `/tsp/v1/vehicles/${vin}/state` then finds that row. `UPDATE_OBJECT` and `DELETE_OBJECT` change and remove it. This was measured on the deployed virtual service (see [Runtime rows: the evidence](#runtime-rows-the-evidence)). No SQL mode is necessary. The conformance suite passes on all three virtual services: 41 of 41 checks.

## What exists

Account 291446, workspace 2194183. Location: BlazeMeter cloud, US East (Virginia), 1 replica. Endpoint HTTPS. A request that matches no transaction gets `404` with the text `No match Found`.

| Upstream | Service (id) | Virtual service (id) | Transactions | Service data |
| --- | --- | --- | --- | --- |
| TSP | `drivelink-tsp` (448859) | `drivelink-tsp` (373329) | 43 | Entity `vehicles_csv` from [data/tsp/vehicles.csv](data/tsp/vehicles.csv): the two baseline cars |
| CRM | `drivelink-crm` (448860) | `drivelink-crm` (373332) | 14 | Entities `contacts` (contact `C-usr-1001`, Alex Rivera, `alex.rivera@drivelink.test`) and `cases` (case `CS-100001`). Global variable `case_seq` = `100001`. |
| DMS | `drivelink-dms` (448861) | `drivelink-dms` (373333) | 5 | Entity `dealers_csv` from [data/dms/dealers.csv](data/dms/dealers.csv): `sc-204`, `sc-311`, `sc-415` |

The endpoints are in `secrets.properties` in the repository root (gitignored): `TSP_VS_URL`, `CRM_VS_URL`, `DMS_VS_URL`. Use them as `TSP_BASE_URL`, `CRM_BASE_URL` and `DMS_BASE_URL` of the services. The paths start with `/tsp/v1/`, `/crm/v2/` and `/dms/`.

| File | Content |
| --- | --- |
| [sv.py](sv.py) | The command line tool (standard library only). See [Commands](#commands). |
| [drivelink-tsp-service.json](drivelink-tsp-service.json), [drivelink-crm-service.json](drivelink-crm-service.json), [drivelink-dms-service.json](drivelink-dms-service.json) | The service exports: all transactions with their processing actions, plus `serviceData` (the data model and the global variables). `sv.py export` removes timestamps and user names. The exports have no keys and no endpoints. |
| [data/](data/) | The CSV files of the TSP and DMS service data. The CRM data model is in its export (`serviceData.dataModel`). |
| [conformance/](conformance/) | The pytest suite for section 7. It runs against any base URL. |

## What is stateful, and how

| Upstream | State | Write | Read |
| --- | --- | --- | --- |
| TSP | One row per car in `vehicles_csv`: `vin, powertrain, locked, engineOn, batteryPct, rangeMi, fuelPct, odometerMi, acTargetPct, dcTargetPct, lat, lon` | `POST /tsp/v1/enrollments`: `STORE_OBJECT` (a new VIN) or `UPDATE_OBJECT` (a VIN that exists). Commands `LOCK`, `UNLOCK`, `START`, `STOP` and `PUT .../charge-limits`: `UPDATE_OBJECT`, filter `vin EQUALS ${vin}`. `DELETE /tsp/v1/enrollments/{vin}`: `DELETE_OBJECT`. | `equals_url` `/tsp/v1/vehicles/${vin}/...` selects the row; the response uses `${locked}`, `${batteryPct}` and the other fields |
| CRM | `contacts` (one row per contact), `cases` (one row per case), `case_seq` (counter) | `POST /crm/v2/contacts`: `STORE_OBJECT` (`id` = `C-<externalId>`) or `UPDATE_OBJECT` (an `externalId` that exists). `POST /crm/v2/cases`: `INCREMENT_VALUE case_seq`, then `STORE_OBJECT` with `caseNumber` = `CS-${case_seq}`. `DELETE /crm/v2/contacts/{id}`: `DELETE_OBJECT` on the contact and on its cases. | `equals_url` `/crm/v2/contacts/${id}`. The case list uses `${#each (blazeData 'cases' q)}`, where `q` is `where contactId = "<id>"` (made with `#assign`). |
| DMS | No state. `BookAppointment` and `GetDealer` read `dealers_csv`. | — | Body matcher `matches_xml` `[[//*[local-name()='DealerCode'], equalTo(${DealerCode})]]` selects the dealer row |

The responses take values from the request with response templates: `${jsonPath request.body '$.vin'}`, `${xPath request.body '//*[local-name()="RequestedDate"]/text()'}`, `${request.path.[3]}` (the `tspCommandId` of a poll). New ids come from `${randomValue length=12 type='ALPHANUMERIC' lowercase=true}` (`tsp-<random>`) and `${randomValue length=8 type='NUMERIC'}` (`APT-<digits>`). `${now}` gives `capturedAt` and `createdAt`.

## Runtime rows: the evidence

The risk was that `equals_url` with `${vin}` finds only the rows that the data model generates at deploy time. The prototype checked this on the deployed `drivelink-tsp`, before the full build. All values are measured.

| Step | Request | Result |
| --- | --- | --- |
| 1 | `GET /tsp/v1/vehicles/DLEV26AURA0000101/state` (row from the CSV) | `200`, values of the CSV |
| 2 | `POST /tsp/v1/enrollments` with the new VIN `DLEV26PROTO000002` | `201` |
| 3 | `GET /tsp/v1/vehicles/DLEV26PROTO000002/state` | `200`, the enrolled values |
| 4 | `UNLOCK`, then `GET .../state` | `"locked":false` |
| 5 | `LOCK`, then `GET .../state` | `"locked":true` |
| 6 | `DELETE /tsp/v1/enrollments/DLEV26PROTO000002`, then `GET .../state` | `204`, then `404` (the fallback transaction) |
| 7 | The same steps 2–6 for the ICE VIN `DLGS26PROTO000003` | Same results; `batteryPct` and the charge limits are `null` |
| 8 | Enroll `DLEV26RESET000001`, `sv.py stop`, `sv.py deploy`, `GET .../state` | `200`: the row survives a stop and a start |
| 9 | `sv.py reset`, `GET .../state` of `DLEV26RESET000001` and of the baseline EV | `404` and `200`: a reset removes the runtime rows and keeps the CSV rows |

The CRM showed the same behavior for contacts and cases. `blazeData` with a `where` clause returns rows that were stored at run time, and only the rows of that contact (measured: cases of a second contact are not in the list).

## Scenarios

`X-Scenario` must be in lower case: the matcher is `equals`, which is case sensitive.

| Scenario | Upstream | Behavior |
| --- | --- | --- |
| none (default) | TSP | Polls: `X-Poll-Attempt` 1–2 → `PENDING`, then `SUCCEEDED`. No `X-Poll-Attempt` header → `SUCCEEDED`. |
| `vehicle-offline` | TSP | Commands → `409` problem, code `VEHICLE_OFFLINE`; no state change. State → `connectivity:"OFFLINE"`. |
| `command-fails` | TSP | Command → `202`, no state change. Poll 1 → `PENDING`, then `FAILED`, reason `DOOR_OPEN`. |
| `slow-vehicle` | TSP | Polls 1–8 → `PENDING`, then `SUCCEEDED`. Delay 2–3 s on every TSP call that has a default answer (state, commands, polls, enrollments, charge limits). |
| `vehicle-asleep` | TSP | Polls 1–2 → `PENDING`, reason `WAKING`; 3–4 → `PENDING`; then `SUCCEEDED`. |
| `command-timeout` | TSP | Command → `202`, no state change. Every poll → `PENDING`. |
| `server-error` | TSP | Every TSP request (GET, POST, PUT, DELETE) → `500` problem, code `INTERNAL`. |
| `crm-unavailable` | CRM | Every CRM request → `503` problem, code `UNAVAILABLE`. |
| `dms-no-slots` | DMS | `BookAppointment` for a known dealer → HTTP `500`, SOAP `Fault`, `faultcode` `soap:Server`, `faultstring` `NoAvailability`. |

Errors use the problem shape of section 2 with `application/problem+json`. The virtual services copy `X-Correlation-Id` into the response header and into `correlationId`. When the request has no `X-Correlation-Id`, the value is empty.

## Priorities

The lowest number wins. The virtual-service assignment and the transaction DSL have the same number.

| Priority | TSP | CRM | DMS |
| --- | --- | --- | --- |
| 1 | `server-error` (4 methods); `slow-vehicle` copy of re-enroll | `crm-unavailable` (4 methods) | — |
| 2 | Scenario polls with an `X-Poll-Attempt` regex; `slow-vehicle` copies of the stateful transactions | — | — |
| 3 | Scenario polls without an attempt matcher; `vehicle-offline`, `command-fails`, `command-timeout` commands and state | — | `dms-no-slots` |
| 4 | Default poll attempts 1–2; re-enroll (body `$.vin` equals `${vin}`) | Contact that exists (body `$.externalId` equals `${externalId}`) | — |
| 5 | Default stateful transactions (`equals_url` with `${vin}`) | Default stateful transactions | `BookAppointment`, `GetDealer` (dealer row) |
| 6 | Default poll `SUCCEEDED`; other command types (`HORN_LIGHTS`, `LIGHTS`, `CHARGE_START`, `CHARGE_STOP`) | — | — |
| 8 | Unknown command type → `400` | — | — |
| 9 | Fallbacks: unknown VIN → `404` (state, commands, charge limits); unenroll of an unknown VIN → `204` | Fallbacks: unknown contact → `404`; delete of an unknown contact → `204` | Unknown dealer → SOAP `Fault` `soap:Client` `UnknownDealer` |

A `slow-vehicle` copy is a default transaction plus the matcher `X-Scenario` equals `slow-vehicle`, the delay 2000–3000 ms and the priority of the default minus 3. It has the same processing actions, so a command in `slow-vehicle` changes the state.

## Commands

The key file is `api-key.json` in the repository root. To use another file, set `BLAZEMETER_API_KEY` to its path. `sv.py` never prints the key or the endpoints. Add `--only tsp`, `--only crm` or `--only dms` to work on one virtual service.

```sh
./sv.py status                          # ids, status, transactions, data mode
./sv.py deploy                          # deploy a stopped virtual service, wait until it answers, write its URL
./sv.py stop                            # stop (the state stays)
./sv.py reset                           # configure with keepBlazeData=false: back to the baseline records
./sv.py export                          # write the three <name>-service.json files
./sv.py env                             # write TSP_VS_URL, CRM_VS_URL, DMS_VS_URL to secrets.properties
uv run --with pytest python sv.py test -q    # run the conformance suite against the three virtual services
```

| Command | REST call (`https://mock.blazemeter.com/api/v1/workspaces/2194183`) | Time (measured) |
| --- | --- | --- |
| `deploy` | `GET /service-mocks/{id}/deploy`, then `GET /api/v1/trackings/{uuid}` until `FINISHED`, then `GET /service-mocks/{id}` until `RUNNING` | 28 s for `drivelink-tsp` after a stop |
| `stop` | `GET /service-mocks/{id}/stop` and the tracking | — |
| `reset` | `GET /service-mocks/{id}/configure?keepBlazeData=false` and the tracking | 17–24 s for each virtual service |
| `export` | `GET /services/{sid}/export` (a zip file with the transactions and the data packages) | — |

After `RUNNING`, the endpoint can answer `503` for some seconds (measured once: the first request after a deploy got `503`; a request 15 s later got `200`). `deploy` and `reset` wait until the endpoint answers with another status.

### Reset, stop and start

- `reset` removes all runtime rows. It restores the baseline records and `case_seq` = `100001`. Measured: after a reset, an enrolled VIN gives `404` and the baseline EV gives `200`.
- A plain `configure` (without `keepBlazeData`) also resets the state. Measured during the build: rows enrolled before a plain configure were gone after it. A configure with `keepBlazeData=true` keeps the state.
- `stop` keeps the state. After `deploy`, the rows are still there (measured). The endpoint URL did not change after a stop and a start (measured once).
- Data packs delete their own records (unenroll, contact delete). Thus the state does not grow during normal use. A failed teardown leaves rows until the next `reset`.

## Conformance suite

The suite is in [conformance/](conformance/). It needs Python 3 and pytest. It uses only `urllib` for HTTP. Each run makes new random VINs (data pack format, for example `DLEV26K7MQ2X04711`) and new contact ids (`usr-<uuid>`), and deletes them at the end. Thus it can run again and again against the same virtual service.

```sh
# Against any implementation:
TSP_BASE_URL=http://localhost:8089 CRM_BASE_URL=http://localhost:8089 DMS_BASE_URL=http://localhost:8089 \
  uv run --with pytest pytest conformance -q
# Against the three virtual services (reads secrets.properties, sets EXPECT_BASELINE=1):
uv run --with pytest python sv.py test -q
```

A suite is skipped when its base URL is not set. `EXPECT_BASELINE=1` adds the checks of the baseline records (the two cars and contact `C-usr-1001`). The virtual services have these records from the start. `upstream-sim` starts empty, so do not set it there.

| File | Checks |
| --- | --- |
| `test_tsp.py` (22) | Enroll; state of an EV and of an ICE car (null, 0 and `false` values); enroll again; unknown VIN `404`; unenroll `204` then `404`; state per car; `LOCK`/`UNLOCK`; `START`/`STOP`; other command types; unknown type `400`; new command ids; default polls; charge limits; the six scenarios; the baseline cars |
| `test_crm.py` (9) | Create, read and delete a contact; unknown contact `404`; cases (create, list, per contact); quotes, backslashes and new lines in text; `crm-unavailable`; the baseline contact |
| `test_dms.py` (10) | `BookAppointment` for each dealer (`ScheduledDate` = `RequestedDate`, `DealerName`, `APT-<digits>`); `SOAPAction` with and without quotes; new appointment ids; `dms-no-slots`; `GetDealer` for each dealer; unknown dealer fault |

### Results (measured)

| Target | Result |
| --- | --- |
| The three virtual services, `sv.py test` | 41 passed. Three runs in a row, each with new data: 41 passed each time (41–45 s for each run). |
| `upstream-sim` (local, `uvicorn` on port 18089, the version in the work tree on 2026-11-20) | 38 passed, 3 skipped (the baseline checks), in 13 s. |

## Differences from section 7 and from upstream-sim

| Topic | Contract or upstream-sim | Virtual service |
| --- | --- | --- |
| Poll of an unknown `tspCommandId` | upstream-sim: `404` | Answers like a known command. SV does not store commands; the poll answer depends only on `X-Poll-Attempt` and `X-Scenario`. |
| Poll count | The server counts polls (upstream-sim uses the header, else its own count) | Only `X-Poll-Attempt`. Without the header, a poll gets `SUCCEEDED`. vehicle-service always sends the header (section 7.1). |
| Scenario of a poll | upstream-sim falls back to the scenario of the command | The `X-Scenario` of the poll request. vehicle-service forwards `X-Scenario` on every call, so the result is the same. |
| `X-Scenario` value | upstream-sim: not case sensitive | Case sensitive |
| Request validation | upstream-sim: `400` for a bad enrollment, bad charge limits, a contact without `externalId` or `email`, a SOAP envelope that is not valid | Only an unknown command type gives `400`. Other bad bodies are accepted. |
| Enrollment defaults | upstream-sim: defaults per powertrain for missing fields (for example `batteryPct` 80) | A missing or null field is `null`; `locked` defaults to `true`; `lat`/`lon` default to the Harbor District location |
| DMS `SOAPAction` | upstream-sim: optional (taken from the body element); a mismatch gives the fault `ActionMismatch` | Required (with or without quotes). No `ActionMismatch` and no `InvalidRequest` faults. A request without `SOAPAction` gets `404` `No match Found`. |
| CRM case list order | upstream-sim: newest first | In the order of creation |
| Credentials | upstream-sim checks `X-Tsp-Api-Key` and the bearer token when they are set | Not checked |
| No `X-Correlation-Id` | upstream-sim makes one | Empty `correlationId` and an empty response header |
| No match | upstream-sim: `404` problem JSON | `404`, text `No match Found` (for paths outside the contract) |

## Findings about SV

All of these are measured on deployed virtual services unless the text says "inferred".

- `equals_url` with a dataset variable finds rows that `STORE_OBJECT` adds at run time. `UPDATE_OBJECT` and `DELETE_OBJECT` with the filter `{"key":"vin","operation":"EQUALS","values":["${vin}"]}` change those rows.
- A body matcher can use a dataset variable: `matches_json` `[[$.vin, equalTo(${vin})]]` and `matches_xml` `[[//*[local-name()='DealerCode'], equalTo(${DealerCode})]]`.
- A response template that contains `}}}` after SV turns `${...}` into `{{...}}` breaks the whole transaction without an error. The transaction then never matches. Example: `"dcTargetPct":${jsonPath request.body '$.dcTargetPct'}}`. Put a space before the last `}`.
- `defaultIfEmpty` treats `false` and `0` as empty. Use `${#eq (jsonPath request.body '$.x') ''}null${else}${jsonPath request.body '$.x'}${/eq}`. `jsonPath` gives an empty string for a JSON `null` and for a missing field.
- A template that reads a missing request header stays as literal text (for example `${request.headers.X-Correlation-Id}`). Use `${#if request.headers.X-Correlation-Id}...${/if}`.
- `${toJson value}` writes a JSON string with escapes. Without it, a quote in a value breaks the JSON (measured: a case subject `Says "hello"` gave invalid JSON).
- `blazeData` with a literal `where` string filters rows (`'where contactId = "C-other"'`). A `where` string built with `concat` did not filter: all rows came back. Inferred: `concat` is not a helper. A string made with `#assign` works.
- An `INCREMENT_VALUE` action runs before the response. The response shows the new value of the global variable.
- In `create_from_schema`, a generator in quotes (for example `"\"C-usr-1001\""`) gives a fixed value. With `repeat: 1`, the entity has exactly that row.
- The sandbox (`create_and_test`, `test_request`) did not match the SOAP body matcher, also with a literal `equalTo(sc-311)`. `generation_status` stayed `false`. The same transaction matched on the deployed virtual service. Use the deployed virtual service as the reference check.

## Cost

A running virtual service uses the SV allowance of the account. The API shows `metadata.limits.percentage: 0` for all three virtual services; it does not show a price. The three virtual services are left `RUNNING` for the environment. Stop them with `./sv.py stop` when no environment in mode `virtual` uses them. The state stays during a stop.

## Open issues

- The transactions were built with the BlazeMeter SV MCP tools and the REST API. The exports are the record of the build. No script makes the transactions again from zero.
- Inferred, not measured: two `POST /crm/v2/cases` at the same moment can get the same `case_seq`, because SV does not lock the counter.
- The transport stalls of 68–97 s that the mobile-api virtual service showed (see [../mobile-api/README.md](../mobile-api/README.md)) were not seen here. The suite has a 45 s timeout and one retry for each request.
