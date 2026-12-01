# DriveLink Demo: Taming Test Complexity with Perfecto and BlazeMeter

> Exported from the Claude Doc [DriveLink Demo: Taming Test Complexity](https://claude.ai/code/artifact/1b309865-520f-4c7d-a743-a06d464f91b6) on 2026-11-23. The links to running apps, tests and virtual services are in [README.md](README.md#resources).

Nov 22, 2026 · Ben Thompson

## Executive summary

Modern apps are hard to test for three reasons: the UI keeps changing, the systems behind it belong to other teams or other companies, and nobody knows how the services behave under real load. This demo shows one platform that removes each of those blockers on a realistic connected-car stack called DriveLink.

| Complexity the customer feels | What breaks today | Platform answer | Proof point in this demo |
| --- | --- | --- | --- |
| GUI tests break on every UI change | Locator-based scripts fail when the DOM, CSS or test ids change, even when the feature still works | **Perfecto AI** (Perforce Autonomous Testing): plain-language steps that describe what a person sees, run on real devices and browsers | Care Console rewrite from vanilla JS to React: Selenium 10 of 10 pass on the old UI, **0 of 10** on the new one. Perfecto AI: **4 of 4 on both, same steps** |
| Tests wait on systems you do not own | The telematics provider, CRM and dealer system have no test environment, so integration tests are blocked or flaky | **BlazeMeter Service Virtualization**: stateful virtual services at each upstream seam, with fault scenarios on demand | 3 upstream virtual services pass the same **41 of 41** contract checks as the local simulator; any one service can run alone with its neighbours virtualised |
| Performance is a guess until production | Load tests need a full stack, real data and a safe way to reach it | **BlazeMeter performance testing**: the same JMeter plan runs locally, in CI and at cloud scale, with pass/fail criteria | 10-user run, 0 errors; p95 drops from 337 ms (cloud engines, public tunnel) to 115 ms (private location inside the network) |

The story ends with all three running together in one pipeline on every push: API checks first, then the AI mobile test on a real device and a BlazeMeter load test in parallel. All results quoted here were measured on 2026-11-20 and 2026-11-21 in the BlazeMeter SE Demo account.

## The DriveLink story

DriveLink is a fictional connected-car company built as a working enterprise stack, so every claim in this demo runs on real code, real devices and real BlazeMeter tests. Customers recognise it quickly: a mobile app, an internal console for care agents, an API gateway, eight services owned by different teams, and three partner systems nobody controls.

```mermaid
flowchart LR
  subgraph act1["Act 1 · Perfecto AI"]
    app["DriveLink app<br/>real Android device"]
    con["Care Console classic and 2.0<br/>desktop Chrome"]
  end
  subgraph act3["Act 3 · BlazeMeter load"]
    eng["BlazeMeter engines<br/>cloud or private location"]
  end
  gw["Kong API gateway"]
  svc["Services, data stores, Kafka"]
  subgraph act2["Act 2 · Service Virtualization"]
    tsp["TSP"]
    crm["CRM"]
    dms["DMS"]
    int["Internal virtual services<br/>(one part alone)"]
  end
  app --> gw
  con --> gw
  eng --> gw
  gw --> svc
  svc --> tsp
  svc --> crm
  svc --> dms
  svc -.-> int
```

For the live, animated version, open Demo Control (its own repository, `demo-control`) (`platform/bin/control`), at <http://127.0.0.1:18000/>.

Read it left to right: Act 1 tests the two front ends, Act 2 replaces the partner systems with virtual services, and Act 3 drives load from the engines through the gateway to the services and their virtual upstreams. Six more virtual services can stand in for the internal services too, so one team can test its part alone.

Why it resonates with prospects: the app needs a car that responds, the console needs a CRM that answers, and booking a service needs a dealer system. In a real company none of those are available on demand in test. That is the complexity this demo removes.

## Act 1: Perfecto AI keeps GUI tests alive through a UI rewrite

The point of Act 1: a test written as plain-language intent survives a front-end rewrite that breaks every locator-based script.

**The setup.** The Customer Care team is migrating the Care Console from vanilla JavaScript ("classic") to React ("Care Console 2.0"). Both versions run side by side on the same backend and the same session, which is exactly how real migrations ship. The new version has a different layout (top navigation, cards, a modal for "Book service"), different DOM, different CSS and different test attributes (`data-qa` instead of `data-testid`). The features and visible labels are the same.

**What the customer sees fail.** The existing Selenium suite targets classic. Point it at 2.0 and every test stops at its first locator. Nothing is wrong with the app; the scripts are coupled to implementation details that the rewrite changed.

**What Perfecto AI does instead.** A Perfecto AI scenario is a list of steps a person would follow: "Sign in as the care agent", "Search for the customer by VIN", "Verify the Customer 360 shows the CRM tier". It has no locators, no package names and no if/then logic. The AI finds each element by what it looks like and what it says, on a real browser or a real device, and Smart Reporting records every step with screenshots and video.

| Test set | Classic UI | Care Console 2.0 (React) |
| --- | --- | --- |
| Selenium, `data-testid` locators, 10 tests | 10 passed | 0 passed (each fails at its first locator, about 4 min of timeouts) |
| Perfecto AI, plain-language steps, 4 scenarios (17 to 24 steps each) | 4 passed | 4 passed, same step text |

Measured on 2026-11-21, Chrome on Windows 11 in the Perfecto cloud, suite "DriveLink Care Console – A/B regression". The only edit between the two runs was the start URL in step 1. Be precise with customers: the two sets do not cover identical checks (four Selenium checks have no AI scenario yet), so the claim is about survival through change, not coverage parity.

**The mobile half of the story.** The same approach runs on a real Android device against the DriveLink app. Eight scenarios cover sign-in, remote unlock and lock with a PIN, remote start with climate, EV charge limits, vehicle switching, and three failure paths: slow vehicle, vehicle offline and command fails (door open). The failure paths matter for Act 2: the scenario switches the backend behaviour through a demo console, and the AI verifies that the app tells the user the right thing.

**Talk track.** "Your team does not maintain locators any more. It maintains intent. When design ships a new screen, the test still knows what 'unlock the car' means."

## Act 2: Virtual services remove the environment and upstream bottleneck

The point of Act 2: teams stop waiting for systems they do not own, and they can test the failures those systems produce, on demand.

**The pain.** DriveLink depends on three upstreams owned by other companies: the telematics provider (TSP) that talks to the car, the CRM, and the dealer management system (DMS, a SOAP API). None of them offers a test environment. In most customer accounts this is where integration testing stops: tests are skipped, run late against a shared staging system, or fail because a partner sandbox is down.

**What BlazeMeter Service Virtualization does.** Each upstream seam gets a virtual service in the BlazeMeter cloud. These are not static mocks. They keep state, so the demo behaves like the real thing:

- Enroll a new car, and the TSP virtual service stores it. Unlock it, and the next status call says `locked: false`. Delete it, and the status returns 404.
- Log a CRM case, and it appears in that customer's case list, with a case number that counts up.
- Book a service appointment over SOAP, and the DMS answers from its dealer table.

**Failure on demand.** One request header, `X-Scenario`, switches the behaviour. This is the part that lands with QA leads, because these conditions are almost impossible to create against a real partner:

| Scenario | What the virtual service does | What it lets you test |
| --- | --- | --- |
| `vehicle-offline` | Commands return 409, status shows OFFLINE | Offline banner and error copy in the app |
| `command-fails` | Command accepted, then FAILED with reason DOOR\_OPEN | Failure handling and user messaging |
| `slow-vehicle` | 2 to 3 s delay per call, 8 polls before success | Spinners, timeouts, "waiting for vehicle" states |
| `crm-unavailable` | Every CRM call returns 503 | Graceful degradation in the Care Console |
| `dms-no-slots` | SOAP fault NoAvailability | Booking error paths |
| `server-error` | Every TSP call returns 500 | Resilience and retry logic |

**Trust: the same contract, proven.** A conformance suite runs against the virtual services and against the local simulator. All three upstream virtual services pass **41 of 41** checks. For the mobile API, the virtual service is generated from the API contract (126 transactions, 14 scenarios), and a live check of 1,092 requests matched the reference responses. That is the answer to "how do I know the virtual service is not lying to me?"

**Shift left: test one part alone.** Six more virtual services stand in for DriveLink's own internal APIs. A team can start just its own service, with every neighbour virtualised:

| Part under test | Containers needed | Tests (measured 2026-11-21) |
| --- | --- | --- |
| Full environment | 14 | — |
| care-bff alone | 1 | 24 passed in 6 s (measured 2026-11-23, with battery-insights) |
| vehicle-service alone | 4 | 6 passed in 3 s |
| Care Console 2.0 alone | 2 | Browser sign-in, Customer 360, unlock; 9 API checks passed |
| No gateway (Care Console 2.0 and the app) | 1 | Browser sign-in, search, Customer 360, unlock, sign-out, all against the virtual service (measured 2026-11-23) |

**No gateway at all.** `platform/bin/env isolate no-gateway` goes one step further: the gateway does not run either. The DriveLink app points at `drivelink-proto` (Menu → Demo console → "BlazeMeter cloud"), and Care Console 2.0 points at `drivelink-care-api`. The browser calls the virtual service directly. In Demo Control, select the row **no-gateway** on **Test environments**: the gateway and the back end fade out, and the counter goes from 14 containers to 1. Talk track: "The front-end teams need nothing of the back end to build and test. Not the services, not the data, not even the gateway."

**Internal dependencies are the harder case.** Partner systems are easy to explain. The more common blocker inside a customer is another team in the same company: its service is late, down, slow, or sends data nobody expected. DriveLink models this with `battery-insights-service`, owned by a Vehicle Data team. The service is still in development. Only its contract exists, so the virtual service `drivelink-battery-insights` is its only working version. The Customer Care team builds a "Battery health" card in Customer 360 against it today.

| Scenario | The virtual service answers | What the Care Console does (measured 2026-11-23) |
| --- | --- | --- |
| none | Health 94 %, full-charge range 296 mi | Shows the card |
| `insights-unavailable` | 503 | Error in the battery card only; the page loads in 90 ms |
| `insights-slow` | Answer after 4 to 8 s | care-bff stops waiting at its 3 s limit; the page loads in 3.0 s |
| `insights-not-ready` | 202, still calculating | "Calculating battery health. Try again later." |
| `insights-bad-data` | Health 112 %, range −12 mi, confidence null, computed in 2019 | care-bff rejects the answer and names all four bad values; no value is shown |
| `insights-v2-preview` | The owner team's planned version 2, with renamed fields | care-bff rejects it, and the contract suite fails 2 of 8 checks before anyone ships |

The proof: the same 8 contract checks pass on the BlazeMeter virtual service and on the local simulator. With one isolated container and seven virtual services, the care-bff component suite passes 24 of 24 in 6 s.

**Talk track.** "Your teams stop waiting for each other. The consumer builds against the contract on day one, and tests the bad days too: the service is down, slow, half-finished, or sending a negative range. When the owner team changes the contract, a test fails on your side first, not in production."

**Test data that matches across systems.** Virtual services solve "the system is missing". The companion problem is "the data is inconsistent". One customer with one car needs records in five data stores and three upstreams. The DriveLink test-data service makes a fresh data pack through each owner's API, waits until every service has its records, hands the test a manifest, and tears it all down after the run. Every suite gets its own pack, so suites run in parallel without colliding. BlazeMeter Test Data can generate and publish the same kind of data from a data model, which is a natural follow-on conversation.

**Talk track.** "Your partner's sandbox is no longer on your critical path. And the failures you could never reproduce, a car that is offline, a CRM that is down, are now a header you set in a test."

## Act 3: BlazeMeter stress-tests the web services with real user journeys

The point of Act 3: one JMeter plan models a real customer journey, runs at cloud scale with pass/fail criteria, and can run inside the customer's network so nothing has to be exposed.

**A journey, not a URL hammer.** Each virtual user is one customer with their own car from a fresh data pack. It signs in, refreshes the vehicle status, reads charge settings and alerts, and every few iterations sends a remote lock or unlock, polls the command until it finishes, and asserts that the car's lock state actually changed. That last assertion proves the backend, and the stateful virtual upstream behind it, stay correct under load, not just fast.

**Pass/fail, not a dashboard to interpret.** The failure criteria are the service-level objectives the team agreed: p95 of the vehicle status call at or under 1,500 ms, and errors at or under 1 %. A run that breaks either one fails, in BlazeMeter and in the pipeline.

**Two places to run the engines.** This is the slide that answers security reviews.

| Run (10 users, 1 min ramp, 2 min hold) | Engines | Path to the system | Requests | Errors | p95 all (ms) | p95 vehicle status (ms) | Median (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Cloud | BlazeMeter cloud, us-east4 | Internet and a public tunnel | 1,793 | 0 | 337 | 331 | 113 |
| Private location | BlazeMeter agent in a Kubernetes cluster | Internal network, nothing public | 1,924 | 0 | 115 | 231 | 3 |

Measured on 2026-11-20, same JMX, same data pack, upstreams on BlazeMeter virtual services. Our inference from the medians: the internet path adds about 110 ms per request. The status call stays near 230 ms on the private location because vehicle-service calls the TSP virtual service for every status, so that number is the system plus its upstream, not the test path.

**Scale the virtual service, not the partner.** A second plan sends app traffic straight to the mobile API virtual service with up to 500 per-car users. Use it to show that teams can load-test the client side and the gateway before the real backend or the partner is ready, and without paying for the partner's capacity.

**Continuous, not quarterly.** The same tests run from GitHub Actions through the BlazeMeter action on every push. The pipeline runs API monitoring checks first, then a short BlazeMeter load test in parallel with the Perfecto AI mobile test on a real device. Typical time: about 5 minutes for the load stage including engine start.

**Talk track.** "Performance stops being a pre-release event. Every push answers one question: did we just make the car slower to unlock? And your security team never has to open a firewall to get that answer."

## Mockup customer flow: a 45-minute run sheet

Run the demo as one customer's day, not three product tours. The persona below is fictional; swap in the prospect's own words from discovery.

**Persona.** Jordan, Director of Quality Engineering at a mid-size automotive software company. Jordan owns a mobile app, an agent console, and a dozen services that call partner systems. Three complaints from the discovery call: "our UI tests break every sprint", "we cannot test against the telematics vendor", and "we find performance problems in production".

| # | Min | Beat | What you show | What you say |
| --- | --- | --- | --- | --- |
| 1 | 0–3 | Frame the problem | The DriveLink architecture diagram: app, agent console, gateway, eight services, three partner upstreams | "This is your stack in miniature. Three things make it hard to test. We will remove each one." |
| 2 | 3–6 | Show the app works | DriveLink app on a real Android device in Perfecto: sign in, dashboard shows the Aurora EV at 72 % and 226 mi | "A real device in the Perfecto cloud, not an emulator." |
| 3 | 6–10 | Break the old tests | Care Console classic, then 2.0 side by side. Show the Selenium report: 10 of 10 on classic, 0 of 10 on 2.0, each at its first locator | "Same features, same labels. The rewrite changed the DOM, and every script died. Sound familiar?" |
| 4 | 10–16 | AI survives the change | Perfecto AI scenario "Agent unlocks the Aurora, then locks it" in plain English. Show its two Smart Reporting runs: 24 of 24 steps on classic and on 2.0 | "We did not touch a step. The test knows intent, not CSS." |
| 5 | 16–18 | Pivot to dependencies | Point at the TSP, CRM and DMS boxes | "That unlock went to a telematics partner. You do not have that partner in test. Neither do we." |
| 6 | 18–24 | Virtual services | BlazeMeter Service Virtualization: the TSP virtual service, its transactions and its stored car rows. Send an unlock, then a status: `locked: false` | "This is stateful. It remembers the car you just unlocked." |
| 7 | 24–28 | Failure on demand | Run the Perfecto AI scenario "Vehicle offline" or "Command fails" on the device. The app shows the offline banner or "door open" | "One header. A failure you could never schedule with a real partner is now a regression test." |
| 8 | 28–30 | Trust | Conformance results: 41 of 41 on the virtual services and the simulator | "Same contract, proven, both ways." |
| 8b | +3 (optional) | The internal team that is late | Customer 360 in the Care Console with ?scenario=insights-bad-data: the Battery health card names the four bad values and shows none of them. Then ?scenario=insights-slow: the page still loads in 3 s | "This service does not exist yet. Another team owns it. We built and tested the feature anyway, including the day it sends a negative range." |
| 9 | 30–36 | Load the journey | BlazeMeter test `drivelink-gateway-journey`: the JMX journey, failure criteria, then a short run starting | "Every user is a real customer with a real car. We assert the lock state changes, not just a 200." |
| 10 | 36–39 | Cloud vs private | The two-run comparison table: 337 ms vs 115 ms p95, 0 errors each | "Run engines inside your network. Your security team never opens a port." |
| 11 | 39–42 | Close the loop | GitHub Actions run summary: API checks, then mobile AI test and BlazeMeter load in parallel, each with a report link | "This runs on every push. Quality is a pipeline stage, not a phase." |
| 12 | 42–45 | Next step | Proposed pilot: one app flow in Perfecto AI, one partner seam virtualised, one journey under load | "Pick the flow that broke last sprint. We will scope the pilot around it." |

**Shorter cuts.** For 20 minutes, run beats 1, 3, 4, 6, 7, 9 and 11. For a performance-only audience, open on beat 9 and use beats 6 and 7 to explain why the load test is not blocked by partners.

**Live vs recorded.** Device and load runs take minutes. Start the load run (beat 9) and the device scenario (beat 7) a few minutes before you need them, and talk over the reports from the measured runs while they finish.

## Discovery questions, objections and proof points

Ask these before the demo so each act lands on a pain the customer already named.

**Discovery questions**

1. How many UI tests broke in the last release, and how many hours went into fixing locators?
2. Is a front-end rewrite or a design-system change on the roadmap?
3. Which systems do your services call that your team does not own? Which of them has a test environment you can rely on?
4. Which failure conditions from those systems have you never been able to test: timeouts, outages, partial failures?
5. How do tests get consistent data across services today, and how long does a fresh environment take to set up?
6. When did you last find a performance problem in production? What would it have cost to find it in CI?
7. Can load-test traffic leave your network, or must engines run inside it?

**Objections**

| Objection | Answer | Show |
| --- | --- | --- |
| "AI tests are flaky." | The steps describe what a person sees and checks, and every step is recorded with screenshots and video in Smart Reporting. The same 4 scenarios passed every step on two different UIs. | The A/B Smart Reporting runs |
| "We already invested in Selenium and Appium." | Keep them. Perfecto runs Selenium, Appium and Espresso on the same devices. Use AI scenarios where the UI churns, and keep code where it is stable. | Selenium and AI results on the same Perfecto cloud |
| "Mocks drift from the real system." | The virtual services are built from the API contract and checked by a conformance suite that also runs against the real side. | 41 of 41 checks; 1,092-request match |
| "Our mocks are static and cannot do state." | The TSP and CRM virtual services store and update rows at run time: enroll, unlock, lock, delete. | Unlock, then status shows `locked: false` |
| "We cannot expose test systems to a cloud." | Run BlazeMeter engines on a private location inside your network. Nothing is public. | The private-location run: 0 errors, p95 115 ms |
| "Load testing takes weeks to set up." | One JMeter plan runs locally, in CI and in BlazeMeter without change. Data packs remove the data setup. | The same JMX in all three places |

**Proof points to quote**

- Selenium 10 of 10 to 0 of 10 after a React rewrite; Perfecto AI 4 of 4 on both, same steps (2026-11-21).
- Upstream virtual services: 41 of 41 contract checks.
- One service tested alone: 1 container instead of 14, 24 tests in 6 s.
- Load: 10 users, 0 errors, p95 337 ms in the cloud and 115 ms on a private location (2026-11-20).

State only what was measured. Where a number is an inference (for example, the 110 ms internet overhead), say so.

## Demo prep checklist and reset

Do the prep the day before and again 30 minutes before the call. Keys and endpoints stay in the gitignored files at the repository root; never paste them into slides or chat.

**Day before**

- [ ] Start the environment `drivelink-vs` (port 18081) with virtual upstreams: Demo Control → **Test environments** → Start, then **Virtual services** → Upstream dependencies → Virtual (CLI: `platform/bin/env up --name drivelink-vs --port 18081 --upstreams virtual`)
- [ ] Check that the TSP, CRM, DMS and battery-insights virtual services are running: Demo Control → **Virtual services** (CLI: `sv.py status` in `quality-engineering/virtual-services/upstreams/`; `build.py status` in `quality-engineering/virtual-services/internal/`). Run the conformance suite once on **Run tests**
- [ ] Expose the environment for cloud engines and devices: Demo Control → **Test environments** → **Access for Perfecto and BlazeMeter cloud** (CLI: `platform/bin/env expose --name drivelink-vs --apply`)
- [ ] Upload a fresh DriveLink APK built for the gateway to the Perfecto repository, then run the Autonomous Testing suite "DriveLink – Smoke" once
- [ ] Check that the Care Console classic and 2.0 both load and that the agent can sign in
- [ ] Open the measured A/B Smart Reporting runs and the BlazeMeter comparison runs in browser tabs, as a fallback for live runs

**30 minutes before**

- [ ] Reserve the Android device in Perfecto environment "DriveLink Android"
- [ ] Confirm the BlazeMeter test `drivelink-gateway-journey` has a current data pack CSV and the right gateway host
- [ ] Open the tabs in run-sheet order: architecture, device, Care Console, Selenium report, AI reports, Service Virtualization, BlazeMeter test, GitHub Actions run
- [ ] Make sure no other pipeline run is using the demo car (the workflows share one queue)

**After the call**

- [ ] Set the app demo console scenario back to `default` if a failure scenario did not reset
- [ ] Delete any data packs you kept (`DELETE /qe/test-data/v1/packs/{packId}`); the TTL (120 min for the packs of Demo Control) removes forgotten ones
- [ ] Reset the stateful virtual services if you enrolled demo cars: Demo Control → **Virtual services** → Reset on `drivelink-tsp` and `drivelink-crm` (CLI: `sv.py reset`; it keeps the baseline rows)
- [ ] Stop the virtual services that nobody uses (Demo Control → **Virtual services** → Stop; CLI: `build.py stop`) and stop the environment (**Test environments** → Stop; CLI: `platform/bin/env down --name drivelink-vs --volumes`)
