Owner: Customer Care team

# Customer Care

This team folder contains the Care Console. The Care Console is the internal web app for customer care agents. An agent uses it to find a customer, to see the Customer 360, and to help the customer.

| Folder | Content |
| --- | --- |
| [care-bff/](care-bff/) | The `care-bff` service. It serves Care Console 1.x (classic) at `/care/` and the API at `/care/api/*`. It also contains the classic single-page app (`care-bff/public/`) and the A/B routing between classic and next. |
| [care-console-next/](care-console-next/) | Care Console 2.0 (next): the React 18 + Vite + TypeScript implementation, served at `/care/next/` by the `care-console-next` container. Owner: Care Console 2.0 squad. |
| [tests/perfecto-web/](tests/perfecto-web/) | The Care Console web tests. They use Selenium on Perfecto desktop browsers or on local Chrome. They use `data-testid` locators, so they target classic only. |
| [tests/perfecto-playwright/](tests/perfecto-playwright/) | One Playwright flow on Perfecto desktop browsers or on local Chromium: sign in, find a customer, open the Customer 360. It uses roles and labels, so it runs on classic and on next. |
| [tests/perfecto-ai/](tests/perfecto-ai/) | Perfecto AI (Autonomous Testing) scenarios in plain language. The same scenarios run on classic and on next. |
| [tests/isolated/](tests/isolated/) | Component tests of care-bff alone. Its six neighbors are BlazeMeter virtual services (`platform/bin/env isolate care-bff`). They test the sign-in rules, the search, the Customer 360 and the partial failure of each neighbor. |
| [tests/ab-comparison/](tests/ab-comparison/) | The framework migration demo: the two versions, the URLs, and the measured results of the locator tests on both versions. |
| [docs/screens/](docs/screens/) | Screenshots of the Care Console in a local environment (baseline customer Alex Rivera). [docs/screens/ab/](docs/screens/ab/) has classic and next side by side. |

The contract of `care-bff` is in [ARCHITECTURE.md](../ARCHITECTURE.md), section 4. The terms are in [GLOSSARY.md](../GLOSSARY.md).

## Quick start

1. Run the unit and component tests of `care-bff`:

   ```sh
   cd customer-care/care-bff
   npm ci
   npm test
   ```

2. Run the Care Console with fake downstream services:

   ```sh
   npm run dev
   ```

   Open <http://localhost:17106/care/>. Sign in as `agent@drivelink.test` with the password `care-demo`.

3. Run the web tests on local Chrome against the dev run (in a second terminal):

   ```sh
   cd customer-care/tests/perfecto-web
   npm ci
   PERFECTO=off CARE_URL=http://localhost:17106/care/ TEST_DATA_URL=http://localhost:17497/qe/test-data npm test
   ```

## Screens

| Screen | Screenshot |
| --- | --- |
| Sign-in | [01-sign-in.png](docs/screens/01-sign-in.png) |
| Customer search | [02-search.png](docs/screens/02-search.png) |
| Customer 360 at 1280 px | [03-customer-360-1280.png](docs/screens/03-customer-360-1280.png) |
| Customer 360 at 1920 px | [04-customer-360-1920.png](docs/screens/04-customer-360-1920.png) |
| Customer 360 with a CRM failure (scenario `crm-unavailable`) | [05-partial-failure-crm.png](docs/screens/05-partial-failure-crm.png) |

### Care Console 2.0 (next)

| Screen | Classic and next side by side |
| --- | --- |
| Sign-in | [side-by-side-01-sign-in.png](docs/screens/ab/side-by-side-01-sign-in.png) |
| Customer search | [side-by-side-02-search.png](docs/screens/ab/side-by-side-02-search.png) |
| Customer 360 at 1280 px | [side-by-side-03-customer-360.png](docs/screens/ab/side-by-side-03-customer-360.png) |

The single screenshots of each version (`classic-*.png`, `next-*.png`) are in the same folder.
