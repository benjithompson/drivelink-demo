Owner: Customer Care team

# A/B comparison: one Care Console, two front-end implementations

This demo shows a framework migration that runs in tandem before the cut-over. The Care Console has two implementations of the same web app. Both use the same API (`care-bff`, `/care/api/*`) and the same session. Locator-based tests break on the new implementation. Plain-language Perfecto AI tests describe what a person sees, so the same tests run on both implementations.

| Item | Care Console 1.x (classic) | Care Console 2.0 (next) |
| --- | --- | --- |
| Code | [care-bff/public/](../../care-bff/public/) | [care-console-next/](../../care-console-next/) |
| Stack | Vanilla JS ES modules, one CSS file, no build | React 18, Vite, TypeScript, CSS modules |
| Served by | `care-bff` | `care-console-next` (nginx, non-root) |
| URL | `<gateway>/care/` | `<gateway>/care/next/` |
| Layout | Left navigation, dense tables, all forms inline | Top navigation bar, cards and tabs, a modal for "Book service", toasts |
| Test attributes | `data-testid="signin-email"`, ... | `data-qa="login-email-field"`, ... (other names) |
| Footer label | "Care Console 1.x (classic)" | "Care Console 2.0 (next)" |
| Visible labels | "Sign in", "Email", "Password", "Search", "Unlock", "Lock", "Locked", "Unlocked", "AC limit", "DC limit", "Book service", "Log a case", "Log case", "Sign out" | the same |

Screenshots (local environment, baseline customer Alex Rivera):

| Screen | Side by side |
| --- | --- |
| Sign-in | [side-by-side-01-sign-in.png](../../docs/screens/ab/side-by-side-01-sign-in.png) |
| Customer search | [side-by-side-02-search.png](../../docs/screens/ab/side-by-side-02-search.png) |
| Customer 360 at 1280 px | [side-by-side-03-customer-360.png](../../docs/screens/ab/side-by-side-03-customer-360.png) |

## How the traffic goes

```mermaid
flowchart LR
  browser[Agent browser] --> gw[Gateway]
  gw -->|/care/next/...| next[care-console-next<br/>Care Console 2.0]
  gw -->|/care/... and /care/api/...| bff[care-bff<br/>Care Console 1.x + API]
  next -.calls /care/api.-> gw
```

- The gateway route `care-next` (prefix `/care/next`) wins over the route `care` (prefix `/care`), because it is longer.
- `GET /care/` is the A/B entry point. care-bff reads the cookie `care_ui` and can redirect to `/care/next/`.
- An explicit URL always wins. `/care/next/` always shows next. `/care/` shows classic, unless the cookie `care_ui=next` is set.

## Select a version

| You want | Open |
| --- | --- |
| Classic, and keep it (cookie `care_ui=classic`, 30 days) | `<gateway>/care/?ui=classic` |
| Next, and keep it (cookie `care_ui=next`, 30 days) | `<gateway>/care/?ui=next` |
| Next, this time only | `<gateway>/care/next/` |
| Back to classic from next | "Switch to classic" in the footer of next (`/care/next/?ui=classic`) |
| Next from classic | "Try Care Console 2.0" in the left navigation of classic (`/care/?ui=next`) |
| A share of new agents on next | Set `CARE_NEXT_PERCENT` (0 to 100) in `platform/environments/.env`, then `platform/bin/env up`. The default is `0`. |

The session cookie `care_session` has the path `/care`. An agent who signs in to one version is signed in to the other.

## Locator-based tests: Selenium suite

The Selenium suite in [../perfecto-web/](../perfecto-web/) uses `data-testid` locators. It targets classic only. We did not change the tests for next.

Commands (local Chrome, environment `drivelink` on port 18080, dev secrets):

```sh
cd customer-care/tests/perfecto-web
PERFECTO=off CARE_URL=http://localhost:18080/care/      TEST_DATA_URL=http://localhost:18080/qe/test-data npm test
PERFECTO=off CARE_URL=http://localhost:18080/care/next/ TEST_DATA_URL=http://localhost:18080/qe/test-data npm test
```

### Measured results (2026-11-21, local Chrome headless, 1440 x 1000)

| Target | Passed | Failed | Duration |
| --- | --- | --- | --- |
| Classic (`/care/`) | 10 | 0 | 11 s |
| Next (`/care/next/`) | 0 | 10 | 4 min (each test waits 20 s to 30 s for its locator) |

Each run made one `agent` pack and one `ev-owner` pack and deleted both in the `after` hook. No teardown warning was printed.

The failures on next. Each test fails at its first `data-testid` locator:

| Test | Failure message (first line) |
| --- | --- |
| agent signs in | `TimeoutError: Not found: By(css selector, [data-testid="env-badge"])` |
| searches the customer by email | `TimeoutError: Not found: By(css selector, [data-testid="nav-search"])` |
| searches the customer by VIN | `TimeoutError: Not found: By(css selector, [data-testid="nav-search"])` |
| Customer 360 shows the name, the CRM tier and the VIN | `TimeoutError: By(css selector, [data-testid="customer-name"]): expected Sam Nguyen ... last text ""` |
| Unlock makes the car Unlocked, then Lock makes it Locked | `TimeoutError: Not found: By(css selector, [data-testid="cmd-unlock"])` |
| changes the AC charge limit to 70 % and keeps it after a reload | `TimeoutError: Not found: By(css selector, [data-testid="charge-ac-select"])` |
| books a service and sees CONFIRMED | `TimeoutError: Not found: By(css selector, [data-testid="book-dealer"] option:not([value=""]))` |
| logs a CRM case and sees it in the list | `TimeoutError: Not found: By(css selector, [data-testid="case-subject-input"])` |
| shows "CRM unavailable" inline when the CRM fails | `TimeoutError: By(css selector, [data-testid="crm-error"]): expected /CRM unavailable/ ... last text ""` |
| lists the agent actions in the activity log | `TimeoutError: Not found: By(css selector, [data-testid="nav-activity"])` |

The application works on next. A person and a plain-language test see the same functions. Only the locators are different. Other differences would also break the suite after a locator fix: next uses radio buttons for the charge limits (classic: a select), a modal for "Book service", a tab for charging and service, and path URLs (classic: hash URLs such as `#/customers/usr-1001`).

## Plain-language tests: Perfecto AI

The scenarios in [../perfecto-ai/](../perfecto-ai/) describe only what a person sees. One scenario set runs on both versions. Only the start URL in step 1 changes:

| Target | Step 1 URL |
| --- | --- |
| Classic | `<gateway>/care/` (the runs below) or `<gateway>/care/?ui=classic` |
| Next | `<gateway>/care/next/` |

See [../perfecto-ai/README.md](../perfecto-ai/README.md) for the run setup and the Autonomous Testing ids.

### Measured results (2026-11-21, Perforce Autonomous Testing, Chrome 158 on Windows 11, 1920 x 1080)

Suite "DriveLink Care Console – A/B regression" (id 777). Classic: suite run 4569 on environment 634, start 01:44 UTC. Next: suite run 4570 on environment 635, start 01:51 UTC. The four scenarios of a suite run ran at the same time, each in its own browser. The two suite runs ran one after the other.

| Scenario (Autonomous Testing id) | Steps | Classic | Classic duration | Classic report | Next | Next duration | Next report |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1. Agent signs in and finds the customer (2362) | 17 | Passed (17/17 steps) | 2 min 53 s | [report](https://demo.app.perfectomobile.com/reporting/test/e7f7fa9f-d591-4177-9778-e53980a70c6a) | Passed (17/17 steps) | 2 min 31 s | [report](https://demo.app.perfectomobile.com/reporting/test/abc21d3f-c397-4dc3-95c5-e1db5704d247) |
| 2. Agent unlocks the Aurora, then locks it (2363) | 24 | Passed (24/24 steps) | 3 min 01 s | [report](https://demo.app.perfectomobile.com/reporting/test/7d19d5b2-28c8-4625-93f2-c3ca4547b0f0) | Passed (24/24 steps) | 3 min 52 s | [report](https://demo.app.perfectomobile.com/reporting/test/6f56b574-f0a8-43b4-b2b3-4028d220b2e0) |
| 3. Customer 360 overview (2375) | 19 | Passed (19/19 steps) | 2 min 16 s | [report](https://demo.app.perfectomobile.com/reporting/test/4a1576bb-0aec-4df2-b1c3-37bea9eeec10) | Passed (19/19 steps) | 3 min 04 s | [report](https://demo.app.perfectomobile.com/reporting/test/11a92b9a-5fb8-465b-9be1-d7ec993b2cce) |
| 4. Agent logs a CRM case and sees it in the list (2371) | 20 | Passed (20/20 steps) | 4 min 02 s | [report](https://demo.app.perfectomobile.com/reporting/test/175903ca-1ed9-4255-9372-6ce2d45558d4) | Passed (20/20 steps) | 3 min 45 s | [report](https://demo.app.perfectomobile.com/reporting/test/07701a07-2cf1-49b1-a9fe-11645b02e860) |

The duration is the time from the start to the end of the Perfecto execution (measured in Smart Reporting). Autonomous Testing reports longer times (187 s to 307 s, in steps of 60 s). Inferred, not measured: it also counts the device allocation time and rounds to its poll interval.

Each step passed on both targets: the AI did each action and found each checked text on both screens. No step text was changed between the targets, except the URL in step 1 and the run id in scenario 4 (`20261121T0135Z` on classic, `20261121T0150Z` on next). The run id must be new for each run, because both targets write to the same CRM.

Scenario 1 also passed a dry run on classic before the suite runs ([report](https://demo.app.perfectomobile.com/reporting/test/1fe983f9-9a9f-4f1c-8320-a495a434c59c), 3 min 14 s).

### Locators against plain language

| Test set | Classic | Next |
| --- | --- | --- |
| Selenium, `data-testid` locators (10 tests) | 10 passed, 0 failed | 0 passed, 10 failed |
| Perfecto AI, plain-language steps (4 scenarios) | 4 passed, 0 failed | 4 passed, 0 failed |

The two test sets do not cover the same checks. Four Selenium tests have no Perfecto AI scenario: the AC charge limit, book service, "CRM unavailable" and the activity log. The Selenium checks on attributes are listed in "What is not migrated" in [../perfecto-ai/README.md](../perfecto-ai/README.md).

## Browser check of next (2026-11-21, Playwright, environment `drivelink`)

| Flow | Result |
| --- | --- |
| `/care/?ui=next` | `302` to `/care/next/`, cookie `care_ui=next`. A later `/care/` also goes to next. |
| Sign in (`agent@drivelink.test`) | Passed. The top bar shows "Casey Morgan". |
| Search by VIN `DLEV26AURA0000101` | Passed. One card, "Alex Rivera". |
| Customer 360 | Passed. CRM tier GOLD, vehicles Aurora and Solace, alerts, CRM cases. |
| Unlock, then Lock (Aurora) | Passed. Tracker Sending, Queued, Pending, Succeeded. Live status "Unlocked", then "Locked". |
| AC limit 70 %, then back to 80 % | Passed. "Saved now: AC 70 % · DC 90 %", then AC 80 %. |
| Book service (modal) | Passed. Service request `CONFIRMED`. |
| Log case | Passed. The case is in the list. |
| Activity log | Passed. `SIGN_IN`, `COMMAND_UNLOCK`, `COMMAND_LOCK`, `CHARGE_LIMITS` (2), `BOOK_SERVICE`, `LOG_CASE`. |
| `?scenario=crm-unavailable` | Passed. "Unavailable: CRM unavailable (HTTP 503)" and the partial banner. |
| `/care/?ui=classic` | `302` to `/care/`. Classic opened with the same session. |
