# DriveLink demo kit

This folder has the overview of the DriveLink stack, the demo material, and the links to every resource that a demo uses: the running web apps, the BlazeMeter tests, the Perfecto tests and the virtual services.

## Documents

| Document | Audience | Content |
| --- | --- | --- |
| [overview.md](overview.md) | Solution engineers, technical buyers | DriveLink: Continuous Testing for the Connected Enterprise. The problem, the stack, where each Perforce product fits, data packs, measured results, a 20-minute demo script, training labs, demo to production. |
| [demo-guide.md](demo-guide.md) | The presenter | DriveLink Demo: Taming Test Complexity with Perfecto and BlazeMeter. Three acts, a 45-minute run sheet, discovery questions, objections, proof points, a prep checklist and a reset. |

The originals are Claude artifacts. They are private to their owner: [Continuous Testing for the Connected Enterprise](https://claude.ai/code/artifact/b482cc42-3151-4a14-9796-316ceb2999e0) and [Taming Test Complexity](https://claude.ai/code/artifact/1b309865-520f-4c7d-a743-a06d464f91b6). The files in this folder started as copies from 2026-11-23 and are now newer than the originals. Edit the files here.

## Demo Control

Demo Control (its own repository, `demo-control`) is the local web page that runs the demo: start the environment, open the public URL, start and reset the virtual services, and run every test, on the live system map. Start it with `platform/bin/control`. Its home page shows customers the system diagram: who owns each part, and where Perfecto and BlazeMeter remove each blocker. The controls are in its admin console (**Menu → Admin console**). Its app switch (**Menu → App to demo**) selects DriveLink, [Arcwell Health](../demos/arcwell/README.md) (specialty health benefits with EDI claims) or [Perfectum](../demos/perfectum/README.md) (a patient portal with two Demo Apps). The two add-on demos run on the platform of a DriveLink environment.

## Resources

Keys, tokens and virtual service endpoints are not in this repository. They are in the gitignored files at the repository root (`secrets.properties`, `api-key.json`, `perfecto-api-key.json`). See [Keys and local files](../README.md#keys-and-local-files).

### Running web apps

Two environments run on the demo machine, like dev and staging. Each one runs the stack of every demo that is on in it, and each stack has its own choice of local services and virtual services. Each environment has one host port: the gateway. `platform/bin/env list` shows the environments that exist.

| Environment | Gateway | Purpose | Secrets | Public URL |
| --- | --- | --- | --- | --- |
| `dev` | <http://localhost:18080> | Development and tests on this machine | dev | Not possible |
| `staging` | <http://localhost:18081> | Customer demos with Perfecto devices and BlazeMeter cloud engines | random | Yes (`env expose`) |

| App | `dev` | `staging` |
| --- | --- | --- |
| Care Console 1.x (classic) | <http://localhost:18080/care/> | <http://localhost:18081/care/> |
| Care Console 2.0 (next) | <http://localhost:18080/care/next/> | <http://localhost:18081/care/next/> |
| Care Console, A/B entry that keeps next (cookie) | <http://localhost:18080/care/?ui=next> | <http://localhost:18081/care/?ui=next> |
| Mobile API health | <http://localhost:18080/v1/health> | <http://localhost:18081/v1/health> |
| Test data API (needs the header `X-Test-Data-Key`) | `http://localhost:18080/qe/test-data/v1` | `http://localhost:18081/qe/test-data/v1` |

The baseline users: agent `agent@drivelink.test` / `care-demo`; customer `alex.rivera@drivelink.test` / `demo-password`, PIN `1234`, cars `DLEV26AURA0000101` (Aurora EV) and `DLGS25SLACE000202` (Solace).

**Public URL.** Perfecto devices, Autonomous Testing and BlazeMeter cloud engines reach `staging` through a Cloudflare quick tunnel. The host name changes each time the tunnel starts, so it is not in this file:

```sh
cat platform/environments/.state/staging.public-url   # the current tunnel URL
platform/bin/env expose --name staging --apply         # start a new tunnel
platform/bin/env key --name staging                    # the test data key
```

The baseline passwords are public. Close the tunnel after the demo.

**One part alone.** `platform/bin/env isolate <part>` starts one part with a virtual service at each HTTP seam. These environments do not run all the time.

| Part | Environment | URL |
| --- | --- | --- |
| care-bff | `iso-care-bff` | <http://localhost:18090/care/> |
| vehicle-service | `iso-vehicle-service` | <http://localhost:18091> |
| Care Console 2.0 | `iso-care-console` | <http://localhost:18092/care/next/> |
| No gateway: Care Console 2.0 calls the Care API virtual service directly | `iso-no-gateway` | <http://localhost:18093/care/next/> |

**Mobile app.** The DriveLink Android app ("DriveLink Demo" on the device) runs on a Perfecto real device or on an emulator. See [mobile/README.md](../mobile/README.md).

### BlazeMeter

Account "BlazeMeter SE Demo" (291446), workspace "Ben T" (2194183), project "DriveLink" (2613758).

| Test | Id | What it does | Details |
| --- | --- | --- | --- |
| `drivelink-gateway-journey` | [16078709](https://a.blazemeter.com/app/#/accounts/291446/workspaces/2194183/projects/2613758/tests/16078709) | Customer journey through the gateway. Cloud engines in `us-east4-a`, through the tunnel. | [performance/gateway](../quality-engineering/performance/gateway/README.md) |
| `drivelink-gateway-journey-opl` | [16078760](https://a.blazemeter.com/app/#/accounts/291446/workspaces/2194183/projects/2613758/tests/16078760) | The same plan on the private location "bzm-usage-audit-kind" (harbor `6ad4fcc1edae7c60ff0dc3f4`). No tunnel. | [performance/gateway](../quality-engineering/performance/gateway/README.md#private-location-no-tunnel) |
| `drivelink-gateway-journey-tdo` | [16078836](https://a.blazemeter.com/app/#/accounts/291446/workspaces/2194183/projects/2613758/tests/16078836) | The same journey. BlazeMeter Test Data orchestration makes one data pack for each virtual user and deletes it after the run. | [test-data/blazemeter](../quality-engineering/test-data/blazemeter/README.md) |
| `drivelink-api-ci` | [15970009](https://a.blazemeter.com/app/#/accounts/291446/workspaces/2194183/projects/2613758/tests/15970009) | App traffic to the `drivelink-proto` virtual service. The continuous testing pipeline runs it. | [performance/mobile-api](../quality-engineering/performance/mobile-api/README.md) |
| `drivelink-api-load` | [15966561](https://a.blazemeter.com/app/#/accounts/291446/workspaces/2194183/projects/2613758/tests/15966561) | App traffic to `drivelink-proto`, up to 500 users. For demo and scale runs. | [performance/mobile-api](../quality-engineering/performance/mobile-api/README.md) |

Reference runs (the numbers that the documents quote):

| Run | Master | Result |
| --- | --- | --- |
| Cloud engines through the tunnel, 2026-11-20 | [84021922](https://a.blazemeter.com/app/#/masters/84021922) | 1,793 requests, 0 errors, p95 337 ms |
| Private location, 2026-11-20 | [84022096](https://a.blazemeter.com/app/#/masters/84022096) | 1,924 requests, 0 errors, p95 115 ms |
| Test Data orchestration, pass | [84022782](https://a.blazemeter.com/app/#/masters/84022782) | 159 samples, 0 errors |
| Test Data orchestration, fail (no `data-sources` entry) | [84022589](https://a.blazemeter.com/app/#/masters/84022589) | No samples. The evidence for the platform issue. |

**API Monitoring.** The bucket "DriveLink" checks the `drivelink-proto` virtual service; the pipelines run it with [ci/api_monitoring.py](../quality-engineering/api-tests/ci/api_monitoring.py). The tests "Gateway health" and "DriveLink journey (gateway)" check the real services behind the public gateway. See [api-tests/monitoring](../quality-engineering/api-tests/monitoring/README.md). The trigger URL and token are in the gitignored files `api-testing-trigger-url.txt` and `api-testing-token.txt`.

### Service Virtualization

All virtual services are in account 291446, workspace 2194183, BlazeMeter cloud, US East, 1 replica. Open them in BlazeMeter under **Service Virtualization**. The endpoints are in `secrets.properties` (the variable names are in the last column).

| Virtual service | Service id | Virtual service id | Stands in for | Endpoint variable |
| --- | --- | --- | --- | --- |
| `drivelink-tsp` | 448859 | 373329 | Telematics provider (TSP). Stateful. | `TSP_VS_URL` |
| `drivelink-crm` | 448860 | 373332 | CRM. Stateful contacts and cases. | `CRM_VS_URL` |
| `drivelink-dms` | 448861 | 373333 | Dealer system (SOAP) | `DMS_VS_URL` |
| `drivelink-proto` | 447563 | 361664 | The whole mobile API `/v1`. Stateful for 501 cars, 14 scenarios. | `MOCK_BASE_URL` |
| `drivelink-mock` | 447558 | 361526 | The mobile API, no state (legacy). Not in Demo Control. | `LEGACY_MOCK_BASE_URL` |
| `drivelink-identity` | 448865 | 373430 | identity-service internal API | `IDENTITY_VS_URL` |
| `drivelink-vehicle` | 448866 | 373431 | vehicle-service internal API | `VEHICLE_VS_URL` |
| `drivelink-charging` | 448867 | 373432 | charging-service internal API | `CHARGING_VS_URL` |
| `drivelink-aftersales` | 448868 | 373433 | aftersales-service internal API | `AFTERSALES_VS_URL` |
| `drivelink-notification` | 448864 | 373429 | notification-service internal API | `NOTIFICATION_VS_URL` |
| `drivelink-care-api` | 448869 | 373434 | care-bff Care API `/care/api` | `CARE_API_VS_URL` |
| `drivelink-battery-insights` | 449116 | 374757 | battery-insights-service, still in development | `BATTERY_INSIGHTS_VS_URL` |

The 6 Arcwell virtual services and the Perfectum virtual service are in [demos/arcwell/virtual-services/](../demos/arcwell/virtual-services/README.md) and [demos/perfectum/virtual-services/](../demos/perfectum/virtual-services/README.md).

Details and commands (status, deploy, stop, reset):

- Upstreams: [virtual-services/upstreams](../quality-engineering/virtual-services/upstreams/README.md) (`sv.py`)
- Mobile API: [virtual-services/mobile-api](../quality-engineering/virtual-services/mobile-api/README.md) and [proto](../quality-engineering/virtual-services/mobile-api/proto/README.md)
- Internal APIs: [virtual-services/internal](../quality-engineering/virtual-services/internal/README.md) (`build.py`)
- Local stand-in: [virtual-services/upstream-sim](../quality-engineering/virtual-services/upstream-sim/README.md)

### Perfecto and Perforce Autonomous Testing

Perfecto cloud: <https://demo.app.perfectomobile.com>. Autonomous Testing: <https://demo.autonomous-testing.perforce.com>.

**Mobile app: application [227](https://demo.autonomous-testing.perforce.com/application/227)** (BlazeMeter context: account 514413, workspace 2259111). Environment "DriveLink Android" (493), a Perfecto real Android device.

| Suite | Id | Scenarios |
| --- | --- | --- |
| DriveLink – Core | 583 | All 8: sign-in and dashboard (1494), remote unlock and lock (1496), remote start with climate (1497), slow vehicle (1498), vehicle offline (1499), command fails (1500), EV charge limit (1501), switch vehicle (1502) |
| DriveLink – Smoke | 584 | 1494. Use it to check a new APK. |
| DriveLink – CI | 587 | 1494. The continuous testing pipeline runs it. |

See [mobile/tests/perfecto/autonomous](../mobile/tests/perfecto/autonomous/README.md).

**Care Console: application 461**, in the shared workspace 1021830 (account 1002130). Suite "DriveLink Care Console – A/B regression" (777). Environment 634 opens classic, environment 635 opens next. Scenarios 2362, 2363, 2375 and 2371. See [customer-care/tests/perfecto-ai](../customer-care/tests/perfecto-ai/README.md).

Smart Reporting runs of the A/B comparison (2026-11-21, Chrome on Windows 11):

| Scenario | Classic | Next |
| --- | --- | --- |
| 1. Agent signs in and finds the customer | [report](https://demo.app.perfectomobile.com/reporting/test/e7f7fa9f-d591-4177-9778-e53980a70c6a) | [report](https://demo.app.perfectomobile.com/reporting/test/abc21d3f-c397-4dc3-95c5-e1db5704d247) |
| 2. Agent unlocks the Aurora, then locks it | [report](https://demo.app.perfectomobile.com/reporting/test/7d19d5b2-28c8-4625-93f2-c3ca4547b0f0) | [report](https://demo.app.perfectomobile.com/reporting/test/6f56b574-f0a8-43b4-b2b3-4028d220b2e0) |
| 3. Customer 360 overview | [report](https://demo.app.perfectomobile.com/reporting/test/4a1576bb-0aec-4df2-b1c3-37bea9eeec10) | [report](https://demo.app.perfectomobile.com/reporting/test/11a92b9a-5fb8-465b-9be1-d7ec993b2cce) |
| 4. Agent logs a CRM case and sees it in the list | [report](https://demo.app.perfectomobile.com/reporting/test/175903ca-1ed9-4255-9372-6ce2d45558d4) | [report](https://demo.app.perfectomobile.com/reporting/test/07701a07-2cf1-49b1-a9fe-11645b02e860) |

**Coded tests on Perfecto.**

| Suite | Where |
| --- | --- |
| Care Console web tests (Selenium, 10 tests) | [customer-care/tests/perfecto-web](../customer-care/tests/perfecto-web/README.md) |
| Appium integrated journey and APK install test | [mobile/tests/perfecto/appium](../mobile/tests/perfecto/appium/README.md) |
| Espresso core suite and integrated test | [mobile/tests/perfecto](../mobile/tests/perfecto/README.md) |
| AI Scriptless | [mobile/tests/perfecto/scriptless](../mobile/tests/perfecto/scriptless/README.md) |
| A/B comparison: Selenium against Perfecto AI | [customer-care/tests/ab-comparison](../customer-care/tests/ab-comparison/README.md) |

### Pipelines

Repository: <https://github.com/benjithompson/drivelink-demo>.

| Workflow | What it runs |
| --- | --- |
| [Continuous testing](https://github.com/benjithompson/drivelink-demo/actions/workflows/continuous-testing.yml) | On each push to `main`: API Monitoring first, then the Autonomous Testing suite 587 and the BlazeMeter test 15970009 in parallel |
| [BlazeMeter tests](https://github.com/benjithompson/drivelink-demo/actions/workflows/blazemeter-tests.yml) | On demand: API Monitoring, then the tests 15970009 and 15966561 in parallel |
| [Run tests](https://github.com/benjithompson/drivelink-demo/actions/workflows/run-tests.yml) | On demand: one Autonomous Testing suite or one BlazeMeter test |

## About the links

The links to Perfecto Smart Reporting, Autonomous Testing application 227 and BlazeMeter masters come from the files in this repository. The BlazeMeter test links use the standard BlazeMeter URL form for account, workspace, project and test; nobody opened them in a browser when this page was written. The local URLs answered `200` on 2026-11-23, except the `iso-*` environments, which were not running.
