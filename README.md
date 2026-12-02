# DriveLink — an enterprise test environment

DriveLink is a connected-car company: an Android app, an internal web app for customer care agents, an API gateway, eight services, four data stores, an event bus and three upstream systems that other companies own. This repository is a working copy of that stack for demonstrations of the Perforce continuous testing platform (Perfecto, Perforce Autonomous Testing, BlazeMeter performance testing, Service Virtualization, API Monitoring).

**Demo kit:** the overview, the demo guide, the interactive stack map, and links to the running apps, BlazeMeter tests, Perfecto tests and virtual services are in [docs/](docs/README.md).

**Demo Control:** `platform/bin/control` opens one local page that runs every demo on its live system map: environments, public URL, virtual services, test data and tests. It lives in its own repository, `demo-control`, next to this one; DriveLink describes itself to it in `demos/drivelink/demo.json`. `platform/bin/env` uses its environment engine. CI checks out `demo-control` too.

The stack has the problems of a real enterprise:

1. **Upstreams are not available for tests.** The telematics provider (TSP), the CRM and the dealer system (DMS) belong to other companies. No test environment has them. **Solution:** a stand-in at each seam: a BlazeMeter virtual service (mode `virtual`) or the local `upstream-sim` (mode `local`). One conformance suite proves that both obey the same contract.
2. **Test data must be consistent across many systems.** One customer with one car needs records in identity (Postgres), vehicle (Postgres and Redis), charging (Mongo), aftersales (Postgres), notifications (Mongo), the TSP, the CRM and the DMS. Some of these records come from events, so they arrive later. **Solution:** `test-data-service` makes a **data pack** through each owner's own API, waits until every service has its records (the consistency check), and gives a manifest.
3. **A retest needs new data.** Tests change state: lock state, charge limits, bookings, alerts. **Solution:** each test run asks for a new data pack and deletes it after the run (teardown in every service and upstream). A TTL removes forgotten packs. Packs never share records, so test runs can run in parallel.
4. **Teams are isolated.** Each top-level folder belongs to one team, with its own code, contract, data store, Dockerfile, tests and README ([.github/CODEOWNERS](.github/CODEOWNERS)). The shared contract is [ARCHITECTURE.md](ARCHITECTURE.md). The terms are in [GLOSSARY.md](GLOSSARY.md).
5. **An internal dependency is not built yet, or does not behave.** The Customer Care team needs battery health from `battery-insights-service`, which the Vehicle Data team still develops. **Solution:** the contract comes first ([vehicle-data/](vehicle-data/)), and a stand-in answers for the service: the BlazeMeter virtual service `drivelink-battery-insights` or `upstream-sim`. Scenarios make it down, slow, not ready, send values that are not possible, or send the next contract version. care-bff checks every value, so the Care Console never shows a negative range.

<p>
  <img src="mobile/docs/screens/03-home.png" width="180" alt="DriveLink app, Home screen">
  <img src="customer-care/docs/screens/03-customer-360-1280.png" width="520" alt="Care Console, Customer 360">
</p>

## The stack

```mermaid
flowchart LR
  app[Android app<br/>Mobile Apps] -->|/v1| gw
  agent[Care Console<br/>Customer Care] -->|/care| gw
  tests[Tests and pipelines<br/>Quality Engineering] -->|/qe/test-data| gw
  gw[API gateway · Kong<br/>API Platform]
  gw --> idn[identity-service]
  gw --> veh[vehicle-service]
  gw --> chg[charging-service]
  gw --> aft[aftersales-service]
  gw --> ntf[notification-service]
  gw --> bff[care-bff]
  gw --> tdm[test-data-service]
  gw -.GATEWAY_MODE=virtual.-> mvs[(mobile-api<br/>virtual service)]
  idn --> crm[(CRM)]
  veh --> tsp[(TSP)]
  chg --> tsp
  aft --> dms[(DMS · SOAP)]
  bff --> crm
  bff -.in development.-> bis[(battery-insights<br/>stand-in only)]
  bus{{Kafka}}
  idn & veh & chg & aft --> bus --> chg & aft & ntf
```

| Team folder | Owner | Content |
| --- | --- | --- |
| [mobile/](mobile/) | Mobile Apps | The Android app, Espresso, Appium and Playwright tests on Perfecto, Autonomous Testing suites |
| [api-platform/](api-platform/) | API Platform | The Kong gateway ([gateway/](api-platform/gateway/)) and the public mobile API contract ([contracts/mobile-api/](api-platform/contracts/mobile-api/)) |
| [identity/](identity/) | Identity & Access | `identity-service`: customers, agents, tokens. Postgres, Redis. Calls the CRM. |
| [connected-vehicle/](connected-vehicle/) | Connected Vehicle | `vehicle-service`: cars, status, remote commands, trips. Postgres, Redis. Calls the TSP. |
| [energy/](energy/) | Energy & Charging | `charging-service`: charge limits, schedules, climate presets. Mongo. Calls the TSP. |
| [aftersales/](aftersales/) | Aftersales | `aftersales-service`: maintenance, service bookings. Postgres. Calls the DMS (SOAP). |
| [notifications/](notifications/) | Notifications | `notification-service`: alerts from events. Mongo. |
| [customer-care/](customer-care/) | Customer Care | `care-bff` and the Care Console, Selenium tests on Perfecto desktop browsers |
| [vehicle-data/](vehicle-data/) | Vehicle Data | The contract of `battery-insights-service`. The service is in development: a stand-in answers for it. |
| [quality-engineering/](quality-engineering/) | Quality Engineering | `test-data-service`, `upstream-sim`, the virtual services, API tests, end-to-end tests, API Monitoring, performance tests |
| [platform/](platform/) | Platform Engineering | Environments (Docker Compose), data stores, event bus, the `env` command, the public tunnel |

## A/B demo: a front-end migration without broken GUI tests

The Customer Care team migrates the Care Console from plain JavaScript ("classic", `/care/`) to React ("Care Console 2.0", `/care/next/`). Both versions run side by side on the same backend and the same session, before the cut-over. `?ui=next` or `?ui=classic` selects a version (sticky cookie), and `CARE_NEXT_PERCENT` sends a part of new visitors to the new version.

The new version has a different layout, DOM, CSS and test attributes, and the same features and labels. Thus:

| Test type | Classic | Next |
| --- | --- | --- |
| Selenium (locators, `data-testid`) | 10 of 10 pass | 0 of 10 pass: each test stops at its first locator |
| Perfecto AI (Autonomous Testing, plain-language steps, one scenario set, suite 777) | 4 of 4 pass | 4 of 4 pass, with the same steps |

Measured on 2026-11-21 on Perfecto, Chrome on Windows 11. The only change between the two runs is the start URL in step 1, because an Autonomous Testing environment has no start URL. Details and report links: [customer-care/tests/ab-comparison/README.md](customer-care/tests/ab-comparison/README.md). Screenshots of both versions are in [customer-care/docs/screens/ab/](customer-care/docs/screens/ab/).

## Start an environment

You need Docker with Compose 2.24 or later, Python 3.9 or later, and the `demo-control` repository next to this one
(or `DEMO_CONTROL_DIR`).

```sh
platform/bin/env up --name dev --port 18080                          # local upstreams; prints the URLs and the baseline users
platform/bin/env up --name staging --port 18081 --upstreams virtual   # BlazeMeter virtual services at the upstream seams
platform/bin/env pack ev-owner --name dev                            # a new data pack (manifest as JSON)
platform/bin/env key --name dev                                      # the test data key of that environment
platform/bin/env expose --name staging --apply                        # a public HTTPS URL for Perfecto and BlazeMeter
platform/bin/env down --name dev --volumes
```

Each environment gets its own random secrets. The baseline pack has fixed users: customer `alex.rivera@drivelink.test` / `demo-password` (PIN 1234) with the cars `DLEV26AURA0000101` and `DLGS25SLACE000202`, and agent `agent@drivelink.test` / `care-demo`. See [platform/README.md](platform/README.md) and [quality-engineering/test-data/README.md](quality-engineering/test-data/README.md).

## Tests

Every suite makes its own data packs and deletes them. The baseline pack is only for manual demos and Autonomous Testing.

| Suite | Owner | Runs on | Where |
| --- | --- | --- | --- |
| Unit and component tests | each team | the service, with fakes | each service folder |
| Upstream conformance | Quality Engineering | `upstream-sim` and the three virtual services | [quality-engineering/virtual-services/upstreams/conformance/](quality-engineering/virtual-services/upstreams/conformance/) |
| API tests (pytest, contract schemas) | Quality Engineering | gateway `/v1` | [quality-engineering/api-tests/](quality-engineering/api-tests/) |
| End-to-end data-flow tests | Quality Engineering | gateway, Care Console API, events | [quality-engineering/e2e/](quality-engineering/e2e/) |
| API Monitoring (BlazeMeter) | Quality Engineering | public gateway | [quality-engineering/api-tests/monitoring/](quality-engineering/api-tests/monitoring/) |
| Load test (JMeter, Taurus, BlazeMeter) | Quality Engineering | gateway `/v1` | [quality-engineering/performance/gateway/](quality-engineering/performance/gateway/) |
| Care Console web tests (Selenium) | Customer Care | Perfecto desktop browsers or local Chrome | [customer-care/tests/perfecto-web/](customer-care/tests/perfecto-web/) |
| Integrated app journey (Appium, Espresso) | Mobile Apps | Perfecto Android devices or the emulator | [mobile/tests/perfecto/](mobile/tests/perfecto/) |
| App UI and scenario tests (Espresso core suite, Autonomous Testing) | Mobile Apps | mobile-api virtual service | [mobile/tests/perfecto/](mobile/tests/perfecto/) |

## Pipelines

### Integrated environment (each pull request)

[.github/workflows/integrated-environment.yml](.github/workflows/integrated-environment.yml) builds every service from its team folder, starts a short-lived environment on the runner (upstreams: `upstream-sim`), runs the API tests, the end-to-end tests and a 2-minute load test through the gateway, uploads the reports and removes the environment. It needs no secrets.

### Continuous testing pipeline (mobile-api virtual service)

[.github/workflows/continuous-testing.yml](.github/workflows/continuous-testing.yml) runs on each push to `main` and on demand (**Actions → Continuous testing → Run workflow**). Each stage is small, so the pipeline finishes in minutes.

| Stage | Runs | Checks | Typical time |
| --- | --- | --- | --- |
| 1. API tests (the gate) | First. The other stages need it. | Health check, then sign-in → vehicle list → vehicle status with 7 assertions | Under 1 min |
| 2a. Mobile AI tests | After stage 1, parallel to 2b | Autonomous Testing suite "DriveLink – CI": install the app, sign in, check the dashboard | About 6–10 min |
| 2b. Load test | After stage 1, parallel to 2a | 5 users for 2 minutes. Fails if p95 of the status call is over 1,500 ms or errors are over 1 %. | About 5 min, with engine start |

Each job writes its result and a link to its report to the run summary. A manual run can skip the mobile or the load stage.

**The virtual service gate.** Every workflow whose tests call the `drivelink-proto` virtual service starts with the same job, [vs-gate.yml](.github/workflows/vs-gate.yml): it runs the API Monitoring bucket "DriveLink". When the virtual service is stopped or does not answer, the gate fails and no Perfecto or BlazeMeter test starts. Start it with `platform/bin/env vs start proto`, or in Demo Control on **Virtual services**. The pipeline uses it; the workflows that you start by hand ("DriveLink · Run tests" and "DriveLink · BlazeMeter tests", in Demo Control) run the same API Monitoring check first. On this machine, `platform/bin/env run` has the same gate for every virtual service (see Demo Control).

#### Setup

Repository secrets (**Settings → Secrets and variables → Actions**):

| Secret | Value |
| --- | --- |
| `BZM_APITEST_TRIGGER_URL` | Trigger URL of the API Monitoring bucket "DriveLink" (bucket settings) |
| `BZM_APITEST_TOKEN` | API Monitoring access token |
| `PAT_AUTHORIZATION` | The `Authorization` header value for the Autonomous Testing MCP server |
| `BLAZEMETER_API_KEY_ID`, `BLAZEMETER_API_KEY_SECRET` | BlazeMeter API key |

Optional repository variables: `PAT_CLOUD` (default `demo`), `PAT_APPLICATION_ID` (227), `PAT_SUITE_ID` (587), `PAT_ENVIRONMENT_ID` (493), `BLAZEMETER_TEST_ID` (15970009).

#### Run tests on demand

The workflows that you start by hand are in Demo Control, which holds the pipelines of every demo. They check out this repository.

[DriveLink · Run tests](https://github.com/benjithompson/demo-control/actions/workflows/drivelink-run-tests.yml) starts one test stage after the virtual service gate (**Actions → DriveLink · Run tests → Run workflow** in the demo-control repository). It needs the same secrets as the pipeline, in the demo-control repository.

| Input | Values | Runs |
| --- | --- | --- |
| `target` | `perfecto`, `blazemeter`, `both` | The Perfecto job, the BlazeMeter job, or both in parallel |
| `suite` | "DriveLink – CI" 587, "DriveLink – Smoke" 584, "DriveLink – Core" 583 | The Autonomous Testing suite. It runs on a real Perfecto device in environment 493. |
| `blazemeter_test` | `drivelink-api-ci` 15970009, `drivelink-api-load` 15966561 | The BlazeMeter test in project "DriveLink" (account "BlazeMeter SE Demo", workspace "Ben T") |

The two workflows in Demo Control share one queue. The pipeline here has its own queue: do not start a workflow in Demo Control while the pipeline runs, because they use the same demo car.

#### BlazeMeter tests

[DriveLink · BlazeMeter tests](https://github.com/benjithompson/demo-control/actions/workflows/drivelink-blazemeter-tests.yml) in Demo Control runs only the BlazeMeter tests, without Perfecto or Autonomous Testing.

| Stage | Runs | Checks |
| --- | --- | --- |
| 1. API tests | First | The API Monitoring bucket "DriveLink": health check, then sign-in → vehicle list → vehicle status |
| 2. Load tests | After stage 1. `drivelink-api-ci` and `drivelink-api-load` run in parallel with the [BlazeMeter GitHub Action](https://github.com/Blazemeter/github-action). Clear the input `load` to skip them. | 2 users each: 1 min ramp-up, then 2 min hold. A job fails when its test fails the failure criteria. |

The action writes the load into the test configuration in BlazeMeter. The workflow needs the secrets `BZM_APITEST_TRIGGER_URL`, `BZM_APITEST_TOKEN`, `BLAZEMETER_API_KEY_ID` and `BLAZEMETER_API_KEY_SECRET` in the demo-control repository.

## Keys and local files

Keys stay in gitignored files at the repository root: `secrets.properties` (virtual service URLs, `GATEWAY_BASE_URL`), `api-key.json` (BlazeMeter), `perfecto-api-key.json` (Perfecto), `api-testing-token.txt` (API Monitoring). Never commit them.
