Owner: Customer Care team

# Care Console web flow: Playwright on Perfecto

This test runs one Care Console flow with Playwright. It runs on a Perfecto desktop browser (default: Chrome latest on Windows 11) or on local Chromium. The same test runs on both versions of the Care Console: 1.x (classic) at `/care/` and 2.0 (next) at `/care/next/`.

The locators use roles, labels and visible text, not test attributes. The two versions have the same visible labels (see [../ab-comparison/README.md](../ab-comparison/README.md)), so one test covers both. The Selenium suite in [../perfecto-web/](../perfecto-web/) uses `data-testid` and runs on classic only.

## The flow

The flow is the same as the Perfecto AI scenario [care-01](../perfecto-ai/care-01-sign-in-and-find-customer.md). It uses the baseline data of every environment. Nothing changes on the server.

| Step | Checks |
| --- | --- |
| Open the Care Console on the sign-in page | The heading "Agent sign-in" shows. If an agent is signed in, the test signs out first. |
| Sign in as the agent | `agent@drivelink.test` / `care-demo`. The "Search" button and the agent name "Casey Morgan" show. |
| Search the customer by email | The search results (a table on classic, a list on next) show `alex.rivera@drivelink.test` and one "Alex Rivera" link. |
| Open the Customer 360 | The level-1 heading is "Alex Rivera". The page shows the VIN `DLEV26AURA0000101` and the model "Aurora". |
| Sign out | The heading "Agent sign-in" shows again. |

The Playwright projects `classic` and `next` run the flow one after the other, in one browser session.

## Run from Demo Control or the CLI

Demo Control → Run tests → Perfecto → "Care Console web flow". Choose the browser, then select Run. The page runs this command:

```sh
platform/bin/env run drivelink care-web --name <environment> --target local      # local Chromium, through the gateway
platform/bin/env run drivelink care-web --name <environment> --target perfecto   # Perfecto, through the public URL
```

- `--target perfecto` needs the public URL of the environment: `platform/bin/env expose --name <environment>`. The browser is in the Perfecto cloud, so it cannot reach `localhost`.
- The virtual service gate applies: the command stops when a virtual service that the environment uses is not RUNNING.

## Run directly

```sh
cd customer-care/tests/perfecto-playwright
npm ci
npx playwright install chromium
PERFECTO=off GATEWAY_URL=http://localhost:18080 npx playwright test             # local Chromium
PERFECTO=on PUBLIC_URL=https://<public-host> npx playwright test                 # Perfecto
npx playwright test --project next                                               # one version only
```

## Settings

The test reads each setting from the environment first, then from `perfecto.properties` at the repository root. For the security token, it then reads the field `key` of `perfecto-api-key.json` at the repository root. Both files are gitignored. The test never prints the security token.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PERFECTO` | `on` | `off` or `local` runs local Chromium. |
| `CARE_URL` | — | The classic URL, for example `https://<host>/care/`. It wins over the next two. |
| `PUBLIC_URL` | — | On Perfecto: the public URL of the environment. The test adds `/care/`. |
| `GATEWAY_URL` | `http://localhost:18080` | Locally: the gateway URL. The test adds `/care/`. |
| `PERFECTO_SECURITY_TOKEN` | — | Necessary on Perfecto. |
| `PERFECTO_CLOUD` | `demo` | The URL is `wss://<cloud>.perfectomobile.com/websocket`. |
| `PERFECTO_PLATFORM`, `PERFECTO_PLATFORM_VERSION` | `Windows`, `11` | The desktop platform. |
| `PERFECTO_BROWSER`, `PERFECTO_BROWSER_VERSION` | `Chrome`, `latest` | The browser. |
| `PERFECTO_RESOLUTION`, `PERFECTO_LOCATION` | `1920x1080`, `US East` | The screen and the data center. |
| `PERFECTO_JOB_NAME`, `PERFECTO_JOB_NUMBER` | `care-console-playwright`, the GitHub run number or `0` | The Smart Reporting job. |

## How it connects to Perfecto

- The `browser` fixture calls `chromium.connect` with `wss://<cloud>.perfectomobile.com/websocket?<capabilities>`. The capabilities are URL-encoded JSON, so the endpoint holds the token. The fixture removes the token from a connection error, and traces are off.
- Each Playwright test is one Smart Reporting test: `perfecto:report:testStart` before the test and `perfecto:report:testEnd` after it. Each step is a Smart Reporting step (`stepStart`, `stepEnd`). A reporting failure gives a warning; it does not fail the test.
- Playwright is pinned to 1.60.0, the version that the Android test in [mobile/tests/perfecto/playwright/](../../../mobile/tests/perfecto/playwright/) uses on Perfecto.

## Files

| File | Purpose |
| --- | --- |
| [tests/find-customer.spec.ts](tests/find-customer.spec.ts) | The flow. |
| [fixtures.ts](fixtures.ts) | The Perfecto or local browser, and the Smart Reporting commands. |
| [perfecto.ts](perfecto.ts) | The settings and the WebSocket endpoint. |
| [playwright.config.ts](playwright.config.ts) | The projects `classic` and `next`. |
