Owner: Customer Care team

# Care Console web tests

These tests check the Care Console in a desktop browser. They use Selenium WebDriver (`selenium-webdriver`) and Mocha on Node.js 22. They run on a Perfecto desktop browser (default: Chrome latest on Windows 11) or on local Chrome.

Each run makes two new data packs with `test-data-service`: one `agent` pack and one `ev-owner` pack (ARCHITECTURE.md section 6 and section 9). The `after` hook deletes both packs, also when a test fails.

## Tests

The tests run in this order, in one browser session.

| Test | What it checks |
| --- | --- |
| agent signs in | The agent of the `agent` pack signs in. The top bar shows the agent name. |
| searches the customer by email | The search finds the customer of the `ev-owner` pack by email. |
| searches the customer by VIN | The search finds the same customer by the VIN of the pack. |
| Customer 360 shows the name, the CRM tier and the VIN | The Customer 360 shows the customer name, a CRM tier and the pack VIN. |
| Unlock makes the car Unlocked, then Lock makes it Locked | The command progress reaches `Succeeded`. The live status changes to `Unlocked`, then to `Locked`. |
| changes the AC charge limit to 70 % and keeps it after a reload | The AC limit is 70 % after a browser reload. |
| books a service and sees CONFIRMED | A booking at the first dealer gives a `CONFIRMED` service request. |
| logs a CRM case and sees it in the list | A new CRM case with a unique subject is in the case list. |
| shows "CRM unavailable" inline when the CRM fails | The console opens with `?scenario=crm-unavailable`. The CRM card shows "CRM unavailable". The rest of the page is still there. |
| lists the agent actions in the activity log | The activity log has all actions of the run. |

The scenario test needs the CRM stand-in to act on `X-Scenario: crm-unavailable` (upstream-sim and the `drivelink-crm` virtual service do, see ARCHITECTURE.md section 7.2). The care-bff unit tests also check the partial-failure answer.

## Settings

The tests read each setting from the environment first, then from `perfecto.properties` at the repository root. For the security token, they then read the field `key` of `perfecto-api-key.json` at the repository root. Both files are gitignored. The tests never print the security token.

| Variable | Default | Purpose |
| --- | --- | --- |
| `CARE_URL` | `http://localhost:8000/care/` | The Care Console: the public gateway URL + `/care/`. |
| `TEST_DATA_URL` | `http://localhost:8000/qe/test-data` | `test-data-service` through the gateway. |
| `TEST_DATA_KEY` | `dev-test-data-key` | The key of `test-data-service` (header `X-Test-Data-Key`). |
| `PERFECTO` | on | `off` runs local Chrome. |
| `PERFECTO_CLOUD` | `demo` | The cloud name. The URL is `https://<cloud>.perfectomobile.com/nexperience/perfectomobile/wd/hub`. |
| `PERFECTO_SECURITY_TOKEN` | — | Necessary on Perfecto. |
| `PERFECTO_PLATFORM`, `PERFECTO_PLATFORM_VERSION` | `Windows`, `11` | The desktop platform. |
| `PERFECTO_BROWSER`, `PERFECTO_BROWSER_VERSION` | `Chrome`, `latest` | The browser. |
| `PERFECTO_RESOLUTION`, `PERFECTO_LOCATION` | `1920x1080`, `US East` | The screen and the data center. |
| `PERFECTO_JOB_NAME`, `PERFECTO_JOB_NUMBER` | GitHub workflow name and run number | The Smart Reporting job. |
| `HEADLESS` | `true` | `false` shows the local Chrome window. |
| `CHROMEDRIVER_PATH` | — | A chromedriver to use locally. Without it, Selenium Manager gets the driver that fits the installed Chrome. |

## Run locally

1. Start an environment, or start the dev run of `care-bff` with fake services:

   ```sh
   cd customer-care/care-bff && npm ci && npm run dev
   ```

2. In a second terminal, run the tests on local Chrome:

   ```sh
   cd customer-care/tests/perfecto-web
   npm ci
   PERFECTO=off CARE_URL=http://localhost:17106/care/ TEST_DATA_URL=http://localhost:17497/qe/test-data npm test
   ```

   For a real environment, use `CARE_URL=http://localhost:8000/care/` and `TEST_DATA_URL=http://localhost:8000/qe/test-data` (or the gateway URL of that environment).

When a local test fails, the tests save a screenshot in `artifacts/` (gitignored).

## Run on Perfecto

The Perfecto browser must reach the gateway. Use the public tunnel URL of the environment (see [platform/README.md](../../../platform/README.md)).

```sh
cd customer-care/tests/perfecto-web
npm ci
export PERFECTO_SECURITY_TOKEN=...          # or perfecto.properties, or "key" in perfecto-api-key.json
export PERFECTO_CLOUD=demo
export CARE_URL=https://<tunnel-host>/care/
export TEST_DATA_URL=https://<tunnel-host>/qe/test-data
export TEST_DATA_KEY=...
npm test
```

The session has these capabilities: `browserName`, and `perfecto:options` with `securityToken`, `platformName`, `platformVersion`, `browserName`, `browserVersion`, `resolution`, `location`, `scriptName` ("Care Console web tests"), `tags`, `jobName`, `jobNumber` and `jobBranch`.

Each Mocha test is one Smart Reporting test. The tests send `mobile:test:start` (`name`, `tags`) before a test and `mobile:test:end` (`success`, `failureDescription`) after it, through `executeScript`. These are the commands that the Reportium SDK sends. A reporting failure gives a warning; it does not fail a test.

## Files

| File | Purpose |
| --- | --- |
| [test/care-console.test.js](test/care-console.test.js) | The tests. |
| [lib/config.js](lib/config.js) | The settings. |
| [lib/driver.js](lib/driver.js) | The Perfecto or local Chrome session. |
| [lib/reporting.js](lib/reporting.js) | The Smart Reporting commands. |
| [lib/console-page.js](lib/console-page.js) | The page helpers. All locators use `data-testid`. |
| [lib/test-data-client.js](lib/test-data-client.js) | A small `test-data-service` client (a copy for this folder: no shared code between teams). |
