# DriveLink: Continuous Testing for the Connected Enterprise

> Exported from the Claude Doc [DriveLink: Continuous Testing for the Connected Enterprise](https://claude.ai/code/artifact/b482cc42-3151-4a14-9796-316ceb2999e0) on 2026-11-23. The links to running apps, tests and virtual services are in [README.md](README.md#resources).

Nov 21, 2026 · Ben Thompson · updated 2026-11-23 with the internal seams and battery-insights-service

DriveLink is a working, enterprise-shaped demo stack: a mobile app, an internal web app, an API gateway, seven running services owned by separate teams, one more service that is still in development, four data stores, an event bus and three upstream systems that no test environment can have. It shows how Perfecto, Perforce Autonomous Testing, BlazeMeter performance testing, Service Virtualization and API Monitoring work together on one stack, with fresh and consistent test data for every run.

## The problem: why enterprise QA stalls

Most QA teams can write a good test. What stops them is everything around the test: systems they cannot reach, data they cannot get, and environments they cannot trust. DriveLink reproduces the five causes we hear most often from customers.

| Problem | What it looks like in DriveLink | How the stack solves it |
| --- | --- | --- |
| Upstream systems are not available for tests | The telematics provider (TSP), the CRM and the dealer system (DMS, SOAP) belong to other companies. No test environment has them. | A stand-in at each seam: a BlazeMeter virtual service, or a local simulator for offline work. One conformance suite proves both obey the same contract. |
| Test data lives in many stores | One customer with one car needs records in identity (Postgres), vehicle (Postgres, Redis), charging (Mongo), aftersales (Postgres), notifications (Mongo), the TSP, the CRM and the DMS. Some records arrive later through Kafka events. | A test data service builds a **data pack** through each team's own API, waits until every service has its records, and returns one manifest. |
| A retest needs new data | Tests change state: lock state, charge limits, bookings, alerts. Re-using yesterday's data makes tests flaky. | Every run asks for a new pack and deletes it afterwards, in every service and upstream. Packs never share records, so runs can go in parallel. |
| Teams work in isolation | Eleven teams own eleven folders, each with its own code, contract, database, container and tests. | A shared contract, a gateway as the only entry point, and stand-ins that let each team test its part without the others. |
| An internal dependency is not built yet, or does not behave | The Customer Care team needs battery health from `battery-insights-service`. The Vehicle Data team still develops it: only its contract exists. | The contract comes first, and a virtual service answers for the service. Scenarios make it down, slow, not ready, send values that are not possible, or send the next contract version. |

## At a glance

```mermaid
flowchart TB
  subgraph clients["Clients and test tools"]
    app["DriveLink Android app"]
    con["Care Console<br/>classic and 2.0"]
    tools["Perfecto · BlazeMeter · CI"]
  end
  gw["Kong API gateway<br/>the only way in"]
  proto[("drivelink-proto<br/>virtual mobile API")]
  subgraph svcs["Services, one team each"]
    bff["care-bff"]
    idn["identity-service"]
    veh["vehicle-service"]
    chg["charging-service"]
    aft["aftersales-service"]
    ntf["notification-service"]
    tdm["test-data-service"]
  end
  bis[("battery-insights-service<br/>in development: stand-in only")]
  bus{{"Kafka event bus"}}
  subgraph up["Upstream seams: upstream-sim or BlazeMeter virtual services"]
    tsp["TSP (telematics)"]
    crm["CRM"]
    dms["DMS (dealer system, SOAP)"]
  end
  app --> gw
  con --> gw
  tools --> gw
  gw -. "gateway mode virtual" .-> proto
  gw --> svcs
  svcs <--> bus
  veh --> tsp
  chg --> tsp
  idn --> crm
  bff --> crm
  aft --> dms
  bff -. "internal seam" .-> bis
```

For the live, animated version, open Demo Control (its own repository, `demo-control`) (`platform/bin/control`), at <http://127.0.0.1:18000/>.

Every request enters through the gateway. Inside, each team owns one service and one database, and Kafka carries changes between them. Each system that another company owns has a stand-in, and so has battery-insights-service, which nobody runs yet. In front of the services, the whole mobile API has a stand-in too.

## The stack

Eleven teams own eleven top-level folders. Each team ships its own container and owns its own data; no team reads another team's database.

| Team | Component | Technology | Data store | Calls |
| --- | --- | --- | --- | --- |
| Mobile Apps | DriveLink Android app | Kotlin, Jetpack Compose | — | Gateway `/v1` |
| Customer Care | Care Console (classic and React 2.0) and its backend for frontend | Node.js, plain JavaScript, React + Vite | — | All services, CRM, battery-insights |
| API Platform | API gateway and the public mobile API contract | Kong 3.9 | — | All services, or the mobile-API virtual service |
| Identity & Access | identity-service: customers, agents, tokens | Node.js | Postgres, Redis | CRM |
| Connected Vehicle | vehicle-service: cars, status, remote commands, trips | Node.js | Postgres, Redis | TSP |
| Energy & Charging | charging-service: charge limits, schedules, climate presets | Python, FastAPI | MongoDB | TSP |
| Aftersales | aftersales-service: maintenance, service bookings | Python, FastAPI | Postgres | DMS (SOAP) |
| Notifications | notification-service: alerts built from events | Node.js | MongoDB | — |
| Vehicle Data | battery-insights-service: battery health and full-charge range (in development; only the contract exists) | — | — | — |
| Quality Engineering | test-data-service, upstream simulator, virtual services, API, end-to-end and performance tests | Python, JMeter | Postgres | All services, upstreams |
| Platform Engineering | Environments, data stores, Kafka event bus, public tunnel | Docker Compose | — | — |

One command starts a full environment, and several environments can run side by side on one machine or CI runner, each with its own random secrets.

## Where each Perforce product fits

Each product covers one layer. Together they test the same journey from the device to the upstream system, with the same data.

| Product | Role in DriveLink | What it proves |
| --- | --- | --- |
| Perfecto | Real Android devices for the app; Windows and Chrome desktop browsers for the Care Console; Smart Reporting for every run | The app and the web console work for real users, on real devices and browsers, against the real backend |
| Perforce Autonomous Testing (Perfecto AI) | Plain-language scenarios for the app and the Care Console | One test survives a full front-end rewrite (see the A/B demo) |
| BlazeMeter Service Virtualization | Stand-ins for the TSP, the CRM and the DMS (stateful, with failure scenarios), for the whole mobile API, for each internal API, and for battery-insights-service, which is not built yet | Teams test without systems they do not own, test one part alone, build against a service before it exists, and force failures on demand |
| BlazeMeter performance testing | A JMeter customer journey through the gateway, from the BlazeMeter cloud or from a private location | The stack meets its response-time and error budgets under load |
| BlazeMeter API Monitoring | A health check and a full customer journey against the public gateway | The environment is up and the critical journey works, between releases |
| PAG (MCP gateway) | One connection that gives AI assistants access to Perfecto, Autonomous Testing, BlazeMeter and Service Virtualization | The whole environment, including the virtual services and the AI test suite, was built and run by an AI assistant through PAG |

## Service Virtualization at the seams

A seam is an HTTP connection where a stand-in can replace the real system. DriveLink has 11 HTTP seams, and each has a BlazeMeter virtual service. There are three kinds: upstream seams (systems that other companies own), the gateway seam (the whole mobile API), and internal seams (the API of another DriveLink team). A switch per environment, or `platform/bin/env isolate`, selects what stands at each.

| Seam | Mode | What stands there | What it isolates |
| --- | --- | --- | --- |
| Services → TSP, CRM, DMS | `virtual` | BlazeMeter virtual services `drivelink-tsp`, `drivelink-crm`, `drivelink-dms` | The whole DriveLink stack, from systems owned by other companies |
| Services → TSP, CRM, DMS | `local` | `upstream-sim`, a container with the same contract | The same, offline (laptops, pull-request CI) |
| Gateway → services | `virtual` (all or per API group) | Virtual service `drivelink-proto`: the whole mobile API, stateful for 501 cars, 14 scenarios | The mobile app, from the whole backend |
| care-bff → identity, vehicle, charging, aftersales, notification; vehicle-service → identity; Care Console → Care API | `env isolate <part>` | `drivelink-identity`, `drivelink-vehicle`, `drivelink-charging`, `drivelink-aftersales`, `drivelink-notification`, `drivelink-care-api` | One part, from the other DriveLink teams |
| care-bff → battery-insights-service | `virtual`, `local` and `env isolate care-bff` | `drivelink-battery-insights` (or `upstream-sim` in `local`) | The Care Console feature, from a service that does not exist yet |

What makes the virtual services realistic:

- **Stateful.** A data pack enrolls a new car at runtime; an UNLOCK changes what the next status shows; a CRM contact and its cases persist. A reset returns to the seed data in about 20 seconds.
- **Failure on demand.** A test sends the header `X-Scenario` (for example `vehicle-offline`, `command-fails`, `slow-vehicle`, `crm-unavailable`, `dms-no-slots`). Every service forwards it, so a test at the gateway triggers an upstream failure deep in the stack.
- **Legacy protocols.** The dealer system is SOAP 1.1 with XML matching and templated responses.
- **One contract, two stand-ins.** The same conformance suite passes on the virtual services (41 of 41 checks) and on the local simulator (38 passed, 3 skipped by design).

### Test one part alone

The internal virtual services are recordings of the real services for the baseline pack. A consumer contract suite runs against the real services and against the virtual services, so the stand-ins stay true. `platform/bin/env isolate <part>` starts one part with a virtual service at each of its HTTP seams.

| Part alone | Containers (a full environment has 14) | Virtual services | Tests (measured) |
| --- | --- | --- | --- |
| care-bff | 1 | identity, vehicle, charging, aftersales, notification, battery-insights, CRM | 24 passed in 6 s (2026-11-23) |
| vehicle-service | 4 (with Postgres, Redis, Kafka) | identity, TSP | 6 passed in 3 s (2026-11-21) |
| Care Console 2.0 | 2 (gateway, care-console-next) | Care API | Sign-in, Customer 360 and Unlock in a browser; 9 Care API checks passed (2026-11-21) |
| No gateway | 1 (care-console-next, files only) | Care API, called directly by the browser; mobile API, called directly by the app | Sign-in, search, Customer 360, Unlock and sign-out in a browser: every API call went to the virtual service, none to a DriveLink server (2026-11-23) |

### No gateway

`platform/bin/env isolate no-gateway` removes the gateway too. The front ends call BlazeMeter virtual services directly: the DriveLink app calls `drivelink-proto` (profile "BlazeMeter cloud"), and Care Console 2.0 calls `drivelink-care-api` from the browser with a bearer token. One container runs instead of 14. The demo shows that a virtual service decouples a front-end team from the whole back end, gateway included.

### A service that is not built yet

`battery-insights-service` belongs to the Vehicle Data team. It is in development: only its contract exists ([vehicle-data/](../vehicle-data/README.md)). The Customer Care team builds a "Battery health" card in the Customer 360 against the virtual service `drivelink-battery-insights` today. One header selects the bad day to test.

| Scenario (`X-Scenario`) | The virtual service answers | What the Care Console does (measured 2026-11-23) |
| --- | --- | --- |
| none | Health 94 %, full-charge range 296 mi | Shows the card |
| `insights-unavailable` | 503 | Error in the battery card only; the page loads in 90 ms |
| `insights-slow` | Answer after 4 to 8 s | care-bff stops waiting at its 3 s limit; the page loads in 3.0 s |
| `insights-not-ready` | 202, still calculating | "Calculating battery health. Try again later." |
| `insights-bad-data` | Health 112 %, range −12 mi, confidence null, computed in 2019 | care-bff rejects the answer and names all four bad values; no value is shown |
| `insights-v2-preview` | The planned version 2, with renamed fields | care-bff rejects it, and the contract suite fails 2 of 8 checks before anyone ships |

The same 8 contract checks pass on the BlazeMeter virtual service and on the local simulator. When the Vehicle Data team ships the service, the same suite runs against it first.

## Test data on demand: data packs

A data pack is a set of related test records in every data store and upstream, with one id (`pk-xxxxxx`). Any test, in any tool, gets fresh data with one call and returns it with another.

The data pack service in DriveLink is a custom reference pattern, not a Perforce product. It shows the problem and one solution. The next section shows which Perforce products do the same jobs.

1. **Request.** A test calls `POST /qe/test-data/v1/packs` through the gateway with a template (`ev-owner`, `ice-owner`, `two-car-household`, `fleet`, `agent`) and a TTL.
2. **Provision.** The test data service creates customers through identity (which creates the CRM contact) and cars through vehicle (which enrolls them at the TSP and makes trips). It uses each team's own API, never a back door into a database.
3. **Propagate.** Kafka events carry the new cars to charging, aftersales and notifications, which build their own records.
4. **Consistency check.** The service polls each team's test data hook until every store has what it must have, then marks the pack READY.
5. **Use.** The test gets a manifest: emails, passwords, PINs, VINs and upstream ids. A performance test gets the same as a CSV file, one row per virtual user.
6. **Teardown.** `DELETE` removes every record in every service and upstream. A background job removes forgotten packs when their TTL ends.

A 200-customer fleet pack was READY in 1.45 s against test doubles; a 10-customer pack against the live stack with virtual upstreams was READY inside the 60-second wait. A fixed **baseline pack** with known users stays for manual demos and Autonomous Testing.

## Perforce options for test data

BlazeMeter Test Data does the data pack job for performance tests without a wrapper script: it creates the data in the system before the run, feeds it to JMeter, and deletes it after. An AI agent set this up end to end through the REST API and proved it with a run.

| Job | Custom pattern in DriveLink | Perforce option | Status in DriveLink |
| --- | --- | --- | --- |
| Generate realistic values | Python generator in the test data service | **BlazeMeter Test Data** generator functions and CSV sources in a test data model | Proven: sequence, UUID and CSV values in a model attached to a test |
| Create the data in the system before the run | A script calls the test data service | **BlazeMeter Test Data Orchestration**: API calls from BlazeMeter before the run; values from each response go into that data row | Proven: one data pack per virtual user, created before the engines started |
| Feed the data to the virtual users | CSV file uploaded with the test | The test data model, one row per virtual user | Proven: each user signed in as its own pack customer |
| Delete the data after the run | `DELETE` in the script's exit handler | Orchestration clean-up requests | Proven: every pack deleted, also after a failed run |
| Upstream records (car at the telematics provider, CRM contact) | Written by the services during provisioning | **Service Virtualization** datasets and runtime state updates | Proven: new cars and contacts stored at runtime, reset in about 20 s |
| Database copies per environment, rewind, masked production data | Teardown through each team's API | **Delphix**: virtual copies of each database, bookmarks and rewind, masking | Not set up in DriveLink |
| Data for each AI test scenario | Fixed baseline pack | **Autonomous Testing** connection to a Delphix bridge, per scenario | Available in the Autonomous Testing tools; not tested |

The proof run: BlazeMeter test `drivelink-gateway-journey-tdo`, 2 users, 1-minute hold. Orchestration created 2 packs before the engines started; the run had 159 samples and 0 errors; both packs were deleted after the run.

What to know before a customer demo:

- **One pack per row.** A request that runs once cannot spread one large response over many rows, so each virtual user gets its own small pack.
- **Where the calls run.** Orchestration calls come from the BlazeMeter cloud, so the system must be reachable from there, or the private location must have data orchestration turned on.
- **Secrets.** The key that the orchestration sends is stored in the test configuration, where workspace members can read it. Use a key that is only for that test.
- **A platform issue and its workaround.** A test whose Taurus file has no `data-sources` entry did not receive the generated CSV file on the engine. Adding one small entity listed in `data-sources` fixed it.

The step-by-step API setup, a glossary that maps BlazeMeter terms to ours, and a command-line tool are in `quality-engineering/test-data/blazemeter/` in the repository.

## The A/B migration demo: one AI test, two frameworks

The customer question: *"We are rewriting our web front end. Will our GUI regression tests survive?"* DriveLink answers it live. The Customer Care team migrates the Care Console from plain JavaScript ("classic", `/care/`) to React 18 ("Care Console 2.0", `/care/next/`). Both run side by side on the same backend and the same session, as in a real phased cut-over; a cookie and a rollout percentage decide which version a user sees.

The new version keeps the features and the words a person reads, and changes everything else: layout (top bar instead of side bar, cards and tabs instead of tables, a modal for booking), HTML structure, CSS and test attributes.

| Test type | Classic | React 2.0 |
| --- | --- | --- |
| Selenium, locator-based (10 tests) | 10 of 10 pass | 0 of 10 pass: every test stops at its first locator |
| Perforce Autonomous Testing, plain-language (4 scenarios, 80 steps) | 4 of 4 pass | 4 of 4 pass, same steps |

The four AI scenarios: an agent signs in and finds the customer; unlocks the car and locks it again; checks the customer overview (CRM tier, cars, alerts); logs a CRM case and sees it in the list. They ran in Chrome on Windows 11 on Perfecto. The only text that differs between the two runs is the start URL in step 1, because an Autonomous Testing environment has no start URL field.

The message for the customer: locator-based suites tie test cost to front-end code, so a migration means a test rewrite. Plain-language tests tie the test to what the user sees, so the same suite verifies both versions during the cut-over and keeps working after it.

## Measured results

Every suite below ran on this stack on 20–21 November 2026, and each made and deleted its own data packs.

| Suite | Tool | Target | Result |
| --- | --- | --- | --- |
| API tests (contract schemas, auth, commands, scenarios, events) | pytest | Gateway, local and virtual upstreams | 184 passed, 1 opt-in skipped; 9 s with 4 parallel workers |
| End-to-end data flow (app → events → Care Console → teardown) | pytest | Gateway and Care Console API | 4 passed, 1 skipped (needs direct internal access) |
| Upstream conformance | pytest | 3 BlazeMeter virtual services | 41 of 41 checks |
| Care Console regression | Selenium on Perfecto | Chrome, Windows 11 | 10 of 10 |
| App journey: install, sign in, unlock, API check, lock | Appium on Perfecto | Real Android device | 5 of 5 |
| A/B regression, classic and React | Autonomous Testing on Perfecto | Chrome, Windows 11 | 4 of 4 on each version |
| Gateway health and customer journey | BlazeMeter API Monitoring | Public gateway | 6 of 6 and 29 of 29 assertions |
| Load, 10 users, 3 min | BlazeMeter, cloud engines (US East) through a tunnel | Gateway | 1,793 requests, 0 errors, p95 337 ms |
| Load, 10 users, 3 min | BlazeMeter, private location in Kubernetes | Gateway | 1,924 requests, 0 errors, p95 115 ms |
| Load, 20 users, 2 min | JMeter 5.6.3, local | Gateway | 1,625 requests, 0 errors, status p95 30 ms |

The two BlazeMeter runs used the same script and the same data pack. Their medians (113 ms against 3 ms) show the cost of the public path; the private location measures the system, not the network to it.

## Demo script: 20 minutes

Before the meeting: in Demo Control, start the environment `drivelink-vs` with virtual upstreams (CLI: `platform/bin/env up --name drivelink-vs --port 18081 --upstreams virtual`), open the public URL (**Test environments → Access for Perfecto and BlazeMeter cloud**; CLI: `env expose --apply`), and open the Perfecto and BlazeMeter consoles in browser tabs. Reset the test data in Demo Control (**Test environments → Reset test data**; CLI: `env reset`) so the demo car starts locked.

1. **The problem (2 min).** Show the architecture diagram. Ask the customer how many of these systems their QA team can reach in a test environment today, and how long it takes to get consistent data into all of them.
2. **Virtual services (3 min).** In BlazeMeter, open `drivelink-tsp`. Show the stateful vehicle record and the scenario transactions. Point out that the stack never knows it is talking to a stand-in.
3. **Fresh data in one call (2 min).** On **Run tests** in Demo Control, make a `two-car-household` data pack (CLI: `platform/bin/env pack two-car-household --name drivelink-vs`). Show the manifest: one id, two cars, a CRM contact, and a consistency report across five services.
4. **The app on a real device (4 min).** Run the Appium journey on Perfecto with that pack. While it runs, open Smart Reporting and show the live video: sign in, the pack's car on the Home screen, unlock, then the API check that the backend agrees.
5. **Fault on demand (2 min).** Send one API call with `X-Scenario: vehicle-offline` and show the 409 that the TSP stand-in produced three hops away. Ask how they test this case today.
6. **The A/B migration (4 min).** Open `/care/` and `/care/next/` side by side. Show the Selenium report: 10 green on classic, 10 red on React. Then show the Autonomous Testing suite: the same plain-language steps, green on both.
7. **Load and monitoring (2 min).** Open the BlazeMeter report of the private-location run (0 errors, p95 115 ms) and the API Monitoring journey that runs the same flow with its own pack.
8. **Close (1 min).** Delete the pack and show the consistency report fall to zero everywhere. Every test in the session cleaned up after itself.

## Training exercises

Each lab takes 20–45 minutes on a laptop with Docker. Labs 1–3 need no Perforce account.

| Lab | Goal | Steps | Done when |
| --- | --- | --- | --- |
| 1. Run an environment | Understand the stack and its modes | `env up` in local mode, then in virtual mode; compare `env status` | Both environments answer, each with its own key |
| 2. Data packs | See why consistent data is hard | Make an `ev-owner` pack, read its consistency report, delete it, read the report again | You can explain why charging and aftersales records arrive after the call returns |
| 3. Break an upstream | Use scenarios for negative tests | Run the API tests, then add a test that sends `X-Scenario: command-fails` and expects `FAILED` / `DOOR_OPEN` | Your test passes on both `local` and `virtual` upstreams |
| 4. Virtual service change | Edit a stand-in through PAG or the BlazeMeter UI | Add a TSP scenario (for example a low 12 V battery), then run the conformance suite | Conformance still passes; your scenario answers |
| 5. Load with real data | Size a fleet pack to the load | `USERS=20 ./run-load.sh` locally, then the same JMX on the BlazeMeter private location | Both runs pass the thresholds; you can explain the latency difference |
| 6. Write an AI test | Plain-language steps that survive a redesign | Write one Autonomous Testing scenario for the Care Console; run it on `/care/` and `/care/next/` | Green on both, with no change except the start URL |

## From demo to production

The demo reaches a laptop through a temporary public tunnel. That is fine for a meeting, but not for a customer's load tests or internal systems. Each product has an enterprise pattern that needs no public exposure.

| Need | Demo shortcut | Enterprise pattern |
| --- | --- | --- |
| Load tests against internal systems | Cloudflare quick tunnel (about 200 requests in flight at most, an extra network hop, no uptime guarantee) | **BlazeMeter private location**: engines run inside the customer's network or Kubernetes cluster. Proven here in a kind cluster, with no tunnel. |
| Virtual services close to the system under test | BlazeMeter cloud virtual services | **Service Virtualization on a private location**: the same agent type runs the stand-ins inside the network |
| Monitoring internal APIs | API Monitoring through the tunnel | **API Monitoring on-premises agent** |
| Perfecto devices and browsers reaching an internal app | Tunnel | **Perfecto Connect**: a secure, supported tunnel from the customer's network to the Perfecto cloud |
| Ephemeral environments per pull request | Docker Compose on a laptop | The same Compose file on a CI runner: the repository's pull-request workflow builds every service, runs the API, end-to-end and load tests, and removes the environment |

Security notes for a public demo: each environment gets random secrets, the test data API needs a per-environment key, and internal endpoints are never routed. The baseline users have published passwords, so close the tunnel after the demo.

## Resources

All paths are in the DriveLink repository. Links to the running apps, BlazeMeter tests, Perfecto tests and virtual services are in [README.md](README.md#resources).

| Resource | Path |
| --- | --- |
| Architecture contract and glossary | [ARCHITECTURE.md](../ARCHITECTURE.md), [GLOSSARY.md](../GLOSSARY.md) |
| Environment command and modes | [platform/README.md](../platform/README.md) |
| Data packs for QA teams | [quality-engineering/test-data/README.md](../quality-engineering/test-data/README.md) |
| Virtual services and conformance suites | [upstreams](../quality-engineering/virtual-services/upstreams/README.md), [internal](../quality-engineering/virtual-services/internal/README.md) |
| battery-insights-service contract | [vehicle-data/README.md](../vehicle-data/README.md) |
| A/B comparison with report links | [customer-care/tests/ab-comparison/README.md](../customer-care/tests/ab-comparison/README.md) |
| Load tests (local, cloud, private location) | [quality-engineering/performance/gateway/README.md](../quality-engineering/performance/gateway/README.md) |
