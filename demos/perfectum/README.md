# Perfectum: the third demo

Perfectum is a fictional patient portal. It has two Demo Apps: a web app and an Android app, each a separate project. Perforce shows Perfecto AI tests on them. This folder holds their shared backend: the **Perfectum Patient API**.

Every Demo Patient, provider, date and value is fictional. No real brand name or mark is in the API.

## The parts

| Part | What it does | Code |
| --- | --- | --- |
| Patient API contract | 9 paths under `/perfectum/api/v1`: sign-in with a 6-digit code, the record of a Demo Patient, refill, book, cancel, read, reset | [contracts/patient-api.openapi.json](contracts/patient-api.openapi.json) (written by [contracts/export.py](contracts/export.py)) |
| perfectum-api | The reference implementation. FastAPI, records in Postgres (database `perfectum`) | [services/app/api.py](services/app/api.py), seed in [services/app/seed.py](services/app/seed.py) |
| perfectum-patient-api | The stateful BlazeMeter virtual service. Same contract, the same state per Demo Patient | [virtual-services/](virtual-services/) |
| Conformance suite | 23 tests that run against either implementation | [virtual-services/conformance/](virtual-services/conformance/) |
| Gateway route | `/perfectum/api` → perfectum-api, or → the virtual service (only when Perfectum is on) | [gateway.yml](gateway.yml) |
| Compose overlay | 1 container and a one-shot database setup | [compose.perfectum.yml](../../platform/environments/compose.perfectum.yml) |

It runs inside a DriveLink environment and uses its gateway and Postgres. It adds no Kafka topic.

Demo Control manages it from [demo.json](demo.json) (the manifest: on or off, the seam, the virtual service, the
conformance suites, the reseed, the Demo Patients, and the commands of the Demo Apps in
[tools/demo_apps.py](tools/demo_apps.py)) and [control/](control/) (the diagram, the page module, and a server plug-in
that reads the state of the Demo Apps).

Each thing that Demo Control does is also a CLI command, run the same way: `platform/bin/env run perfectum` lists
them (`reset-patients`, `web-start`, `web-source`, `web-login-design`, `mobile-build`, `mobile-upload`, the conformance suites, `reseed`), and `platform/bin/env vs start|stop patient-api` starts or stops the cloud service.

## Run it

```sh
platform/bin/env up --name dev --perfectum on                          # perfectum-api behind the gateway
platform/bin/env up --name dev --perfectum on --perfectum-api virtual  # /perfectum/api goes to the virtual service
platform/bin/env up --name dev --perfectum off                         # removes the container; the database stays
```

The API is at `http://localhost:<gateway port>/perfectum/api/v1`. The Android emulator reaches it at `http://10.0.2.2:<gateway port>/perfectum/api/v1`. Perfecto devices use the virtual service URL (`PERFECTUM_API_VS_URL` in `secrets.properties`) or a public gateway URL (`platform/bin/env expose`).

## Run the tests in GitHub Actions

The workflow **Perfectum tests** ([perfectum-tests.yml](../../.github/workflows/perfectum-tests.yml)) runs the Autonomous Testing suite **Perfectum MaiChart – Core Flows v2** (792, application 468) in Chrome. Start it from **Actions → Perfectum tests → Run workflow**. The jobs run in this order; when one fails, the jobs after it do not start.

| Job | What it does |
| --- | --- |
| Virtual service gate | Makes sure that `perfectum-patient-api` runs in BlazeMeter and that `GET /perfectum/api/v1/health` answers 200. When the virtual service is stopped, the gate starts it (input **start_vs**, on by default). |
| API tests | The conformance suite (23 checks) against the virtual service. |
| Reset Demo Patients | All 10 Demo Patients go back to the seed data in the virtual service. The scenarios do not reset, and two of them change the data of a patient. |
| Perfecto AI tests | Checks that the Web Demo App answers at `PERFECTUM_WEB_URL`, then runs the suite and waits for its test runs. |

Each job that calls the virtual service checks it again first ([ci/vs_ready.py](ci/vs_ready.py)). The endpoint of the virtual service is masked in the log.

Before a run, on the Mac (Demo Control → Perfectum → Apps): start the Web Demo App with the data source **Cloud service**, and open its tunnel. Step 1 of each scenario opens the tunnel address, and the repository variable `PERFECTUM_WEB_URL` holds the same address. A new tunnel gets a new address: update step 1 of the scenarios and the variable.

| Setting | Kind | Value |
| --- | --- | --- |
| `BLAZEMETER_API_KEY_ID`, `BLAZEMETER_API_KEY_SECRET` | Secret | The BlazeMeter API key |
| `PAT_AUTHORIZATION` | Secret | The Authorization header of the Autonomous Testing MCP server |
| `PAT_CLOUD` | Variable | `demo` |
| `PERFECTUM_WEB_URL` | Variable | The tunnel address of the Web Demo App, without `/login` |

## The Demo Patients

10 Demo Patients, password `Demo2026!`, code `123456`. They have the same clinical data; only the name and the masked phone differ.

| Id | Username | Name |
| --- | --- | --- |
| p01 | tmorgan | Taylor Morgan |
| p02 | jellis | Jordan Ellis |
| p03 | cnguyen | Casey Nguyen |
| p04 | rpatel | Riley Patel |
| p05 | mbrooks | Morgan Brooks |
| p06 | achen | Avery Chen |
| p07 | qramirez | Quinn Ramirez |
| p08 | dkowalski | Drew Kowalski |
| p09 | jokoro | Jamie Okoro |
| p10 | shart | Skyler Hart (the conformance suite uses this one) |

## Contract rules

These rules keep the API servable by a stateful virtual service:

1. The patient id is in every record path. Each record changes only through its own paths.
2. The record has a fixed shape. "No value" is an empty string, never null or a missing field.
3. The client makes the ids of new objects (`requestId`, the appointment `id`). A new message has the id `msg-<that id>`.
4. A refill request is for one medication. A client sends one request for each selected medication.
5. The client keeps the reference data (providers, locations, pharmacies, reasons) and computes the open times from `seededOn` and the booked appointments.

## Tests

```sh
cd demos/perfectum/virtual-services
PERFECTUM_API_URL=http://localhost:18080/perfectum/api/v1 uv run --with pytest pytest -q conformance
```

Measured on 2026-11-30:

| Implementation | Result |
| --- | --- |
| perfectum-api, in memory | 23 passed |
| perfectum-api through the gateway of environment `drivelink` (Postgres) | 23 passed |
| Virtual service perfectum-patient-api (BlazeMeter cloud) | 23 passed, about 11 s |
| Android Demo App, "Cloud service" source, emulator | All 31 steps of `scripts/screens.sh` passed. Refill, book, cancel and Demo Reset for `cnguyen` changed only record p03. With no network, the app showed the service banner and stayed on the screen. |

To run the suite against the virtual service, set `PERFECTUM_API_URL` to the value of `PERFECTUM_API_VS_URL` plus `/perfectum/api/v1`. See [virtual-services/README.md](virtual-services/README.md) for the build, the reset and the 10 known differences from perfectum-api.

## Clients

| Client | Data sources | Where |
| --- | --- | --- |
| Android Demo App | This phone (offline), Local service, Cloud service | Its own project, ADR 0004 |
| Web Demo App | This browser (offline), Local service, Cloud service (through a Next.js proxy) | Its own project, ADR 0003 |

The Web Demo App has two login designs, A and B, for an A/B test demo: the same labels with different markup, so
the same Perfecto AI scenarios pass on both, where a locator-based test of design A fails on design B. **Login design
A / B** in Demo Control (or `platform/bin/env run perfectum web-login-design --design a|b`) selects one and restarts
the server without a build; the tunnel and its address stay.
