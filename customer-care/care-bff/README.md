Owner: Customer Care team

# care-bff and the Care Console

`care-bff` is the backend for frontend of the Care Console. It serves Care Console 1.x (classic), the single-page app in `public/`, at `/care/` and the API of both Care Console versions at `/care/api/*`. Care Console 2.0 (next) is in [../care-console-next/](../care-console-next/); the gateway routes `/care/next` to that container. The gateway routes `/care` to this service. The contract is in [ARCHITECTURE.md](../../ARCHITECTURE.md), section 4 (care-bff). The API is in [openapi.yaml](openapi.yaml).

Stack: Node.js 22 (ES modules), Fastify 5, `@fastify/static`, `@fastify/cookie`. The Care Console uses vanilla ES modules and one CSS file. It has no build step.

## API

| Method and path | What care-bff does |
| --- | --- |
| `GET /healthz` | Returns `{"status":"UP","service":"care-bff","version",...,"dependencies":{}}`. |
| `GET /care/` | Serves Care Console 1.x (classic), or redirects to Care Console 2.0 (next) (see [A/B routing](#ab-routing)). `GET /care` redirects to `/care/`. |
| `GET /care/api/info` | Returns the environment name (`ENV_NAME`) for the badge, `uiVersions` (classic and next: id, label, path), `nextPercent` and `assignedUi` (the `care_ui` cookie, or `null`). No session is necessary. |
| `POST /care/api/session` | Calls identity `POST /v1/auth/token`. Verifies the JWT with `JWT_SECRET`. Accepts only `role=AGENT`. Sets the session cookie. |
| `GET /care/api/session` | Returns the signed-in agent. |
| `DELETE /care/api/session` | Clears the session cookie. |
| `GET /care/api/customers?q=` | Search. A VIN goes to vehicle `GET /internal/vehicles/{vin}`, then to identity. An email goes to identity `?email=`. Other text goes to identity `?q=`. |
| `GET /care/api/customers/{userId}` | Customer 360 (see below). |
| `POST /care/api/customers/{userId}/cases` | CRM `POST /crm/v2/cases` with `channel` `CARE`. |
| `POST /care/api/vehicles/{vin}/commands` | Agent command: vehicle `POST /internal/vehicles/{vin}/commands`. Then a CRM case note. |
| `GET /care/api/vehicles/{vin}/commands/{commandId}` | Command polling. Calls vehicle `GET /internal/commands/{commandId}`. vehicle-service counts each poll and moves the command to its final state. That call has no ownership check, so care-bff returns `404` when the command is for another VIN. |
| `PUT /care/api/vehicles/{vin}/charge-settings` | Charging `GET`, merge of the body, charging `PUT`. Then a CRM case note. |
| `POST /care/api/vehicles/{vin}/service-requests` | Aftersales `POST /internal/vehicles/{vin}/service-requests`. |

### Headers

- care-bff reads `X-Correlation-Id`. It makes one when the header is absent. It returns the value in the response and sends it on every downstream call.
- care-bff sends `X-Scenario` unchanged on every downstream call.
- care-bff sends `X-Caller: care-bff` on every internal call. It sends `X-Actor: <agent userId>` on every call that an agent session makes.
- care-bff sends `Authorization: Bearer <CRM_API_TOKEN>` to the CRM.

### Session

- The cookie `care_session` is signed (`COOKIE_SECRET`), `HttpOnly`, `SameSite=Lax` and has the path `/care`. Set `COOKIE_SECURE=true` when the gateway uses HTTPS.
- The cookie value is the access token of the agent. care-bff keeps no session state. Thus a restart or a second replica keeps the sessions.
- On each API call, care-bff checks the cookie signature, the JWT signature, `exp`, `iss`, `aud` and `role=AGENT`. A bad session gives `401` with code `TOKEN_EXPIRED`.
- care-bff accepts only JSON request bodies. Together with `SameSite=Lax`, this stops cross-site form posts.

### A/B routing

During the framework migration, two versions of the Care Console run side by side: classic (`/care/`, this service) and next (`/care/next/`, `care-console-next`). The cookie `care_ui` (`classic` or `next`, path `/care`, 30 days, `SameSite=Lax`, not `HttpOnly`) keeps the version of an agent. The code is in [src/ui-routing.js](src/ui-routing.js). care-bff applies these rules to `GET /care/` (and `/care/index.html`), in this order:

1. `?ui=next` or `?ui=classic` sets the cookie and redirects (`302`) to that version. The other query parameters stay, for example `?scenario=`.
2. A `care_ui=next` cookie redirects to `/care/next/`. A `care_ui=classic` cookie serves classic.
3. A new agent (no cookie) goes to next with the probability `CARE_NEXT_PERCENT`. care-bff sets the cookie for both results, so the next visit gives the same version. With `CARE_NEXT_PERCENT=0` (the default) care-bff sets no cookie and serves classic.

An explicit URL always wins: `/care/next/` never reaches care-bff, so a `care_ui=classic` cookie does not redirect it. The redirects have `Cache-Control: no-store`; `GET /care/` has `Vary: Cookie`. care-bff logs each assignment (`msg: "ui assignment"`, `ui`, `reason`). The other static files and the API do not look at the cookie.

### Customer 360

1. care-bff starts these calls in parallel: identity customer, vehicle list, alerts, service centers.
2. When identity answers, care-bff gets the CRM contact and the CRM cases in parallel. The CRM id is `crmContactId` from identity. When identity fails, care-bff uses `C-<userId>` (ARCHITECTURE.md section 7.2).
3. When the vehicle list arrives, care-bff gets the live status, the charge settings (EV only), the service requests and the battery insights (EV only) of each car, in parallel.
4. Each call has its own timeout (`PART_TIMEOUT_MS`, default 3000 ms).
5. A failed part becomes `{"error": "<part> unavailable (<reason>)", "status": <HTTP status>}` in its slot, for example `{"error": "CRM unavailable (HTTP 503)", "status": 503}`. The field `partial` is then `true`.
6. Only an unknown customer (identity `404`) makes the whole call fail (`404`).

#### Battery insights: a dependency that the team does not control

`battery-insights-service` belongs to the Vehicle Data team and is in development ([vehicle-data/](../../vehicle-data/)). A stand-in answers for it (`BATTERY_INSIGHTS_URL`). care-bff does not trust its answers. [src/battery-insights.js](src/battery-insights.js) checks every value against version 1 of the contract:

| Answer | `batteryInsights` slot | Card |
| --- | --- | --- |
| `200` READY, all values possible | The values, plus `stale: true` when `computedAt` is older than 7 days | The values. "Out of date" when stale. |
| `202` COMPUTING | `{"status": "COMPUTING", "retryAfterS": 300}`. Not an error. | "Calculating battery health. Try again later." |
| `200` with a value out of range, missing, or of the wrong type | `{"error": "Battery insights rejected (invalid data: ...)", "invalid": [...]}`, one entry per value. care-bff logs `battery insights rejected` (warn). | The error. No value. |
| `404` (not an EV) | `null` | "This vehicle has no traction battery (ICE)." |
| `503`, a timeout, no answer | `{"error": "Battery insights unavailable (<reason>)"}` | The error. The rest of the page shows. |

The Care Console shows each slot error inline in its card. The page never goes blank.

### Case notes

After an agent command or a charge limit change, care-bff writes a CRM case note: `POST /crm/v2/cases` with `channel` `CARE`, the VIN, and the agent name and id in the description. care-bff finds the contact through the owner of the car (vehicle, then identity). A failed case note does not fail the action. The answer then has `caseNote: {"error": "..."}`.

### Logs

care-bff writes one JSON line per request to stdout: `ts, level, service, correlationId, method, path, status, ms`. The path has no query string, because a search query can contain an email. Agent actions also write a line with `msg: "agent action"`, `action` and `actor`.

## Settings

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8080` | Listen port. |
| `JWT_SECRET` | `dev-only-change-me` | Verifies the identity tokens. Set it in every environment. |
| `COOKIE_SECRET` | derived from `JWT_SECRET` | Signs the session cookie. |
| `COOKIE_SECURE` | `false` | `true` adds the `Secure` flag to the cookie. |
| `IDENTITY_URL`, `VEHICLE_URL`, `CHARGING_URL`, `AFTERSALES_URL`, `NOTIFICATION_URL` | `http://<service>:8080` | Downstream services. |
| `BATTERY_INSIGHTS_URL` | `http://upstream-sim:8080` | battery-insights-service. It is in development, so this is a stand-in: `upstream-sim` or the virtual service `drivelink-battery-insights`. |
| `CRM_BASE_URL`, `CRM_API_TOKEN` | `http://upstream-sim:8080`, empty | The CRM upstream. |
| `GATEWAY_PUBLIC_URL` | `http://localhost:8000` | Read for completeness; the Care Console uses relative URLs. |
| `ENV_NAME` | `local` | The environment badge in the top bar. |
| `PART_TIMEOUT_MS` | `3000` | Timeout of one Customer 360 part. |
| `WRITE_TIMEOUT_MS` | `15000` | Timeout of the other downstream calls (the DMS booking can be slow). |
| `CARE_NEXT_PERCENT` | `0` | The share (0 to 100) of new agents that `GET /care/` sends to Care Console 2.0 (next). See [A/B routing](#ab-routing). |

## Run and test

```sh
npm ci
npm test            # node:test, 58 tests (41 in bff.test.js, 17 in ui-routing.test.js), with fake downstream servers
npm run dev         # fakes on 17491-17497, control on 17499, care-bff on 17106
```

The dev run ([scripts/dev-fakes.mjs](scripts/dev-fakes.mjs)) starts fake identity, vehicle, charging, aftersales, notification, CRM and test-data services with demo data. Open <http://localhost:17106/care/> and sign in as `agent@drivelink.test` / `care-demo`. To make a part fail:

```sh
curl -X POST localhost:17499/fail -d '{"crm":503}'      # the CRM fails
curl -X POST localhost:17499/fail -d '{"vehicle":"timeout"}'
curl -X POST localhost:17499/fail -d '{}'               # no failures
```

The fakes are in [test/support/fakes.js](test/support/fakes.js). The tests and the dev run use the same fakes.

## Docker

```sh
docker build -t care-bff .
docker run --rm -p 8080:8080 -e JWT_SECRET=... -e ENV_NAME=local care-bff
```

The image uses `node:22-alpine` and runs as the non-root user `node`. The build context is this folder only.

## Scenario test hook

Open the Care Console with `?scenario=<name>`, for example `/care/?scenario=crm-unavailable`. The console then sends `X-Scenario: <name>` on each API call, and care-bff sends it to the downstream services. Only the stand-ins (upstream-sim, the virtual services) act on it. The top bar shows an orange "Scenario" badge while a scenario is active. `?scenario=` (empty) clears it. The value stays for the browser tab (sessionStorage).

## Test ids (`data-testid`)

The web tests in [../tests/perfecto-web/](../tests/perfecto-web/) use these ids. They are for classic only. Care Console 2.0 uses other names (`data-qa`, see [../care-console-next/README.md](../care-console-next/README.md)). Do not rename or remove an id without a change to the tests. Rows also have data attributes: `data-user-id`, `data-vin`, `data-request-id`, `data-status`, `data-case-number`, `data-alert-id`, `data-action`, `data-outcome`.

| Screen | Ids |
| --- | --- |
| Shell | `app-root`, `main`, `env-badge`, `scenario-badge`, `agent-badge`, `agent-name`, `signout-button`, `nav-search`, `nav-customer`, `nav-activity`, `activity-count`, `ui-version` (text `Care Console 1.x (classic)`, also on the sign-in page), `ui-try-next` |
| Sign-in | `signin-form`, `signin-email`, `signin-password`, `signin-submit`, `signin-error` |
| Customer search | `search-form`, `search-input`, `search-submit`, `search-hint`, `search-loading`, `search-summary`, `search-results-region`, `search-results`, `search-result-row` (`data-user-id`), `search-result-link`, `search-result-email`, `search-result-vin`, `search-empty`, `search-error` |
| Customer 360 head | `customer-name`, `customer-email`, `customer-user-id`, `customer-role`, `customer-refresh`, `customer-loading`, `customer-error`, `customer-retry`, `partial-banner` |
| Profile and CRM | `profile-card`, `customer-phone`, `crm-card`, `crm-tier`, `crm-ltv`, `crm-contact-id`, `crm-error` |
| Summary | `summary-card`, `summary-vehicles`, `summary-open-cases`, `summary-unread-alerts`, `summary-service-requests` |
| Vehicles | `vehicles-card`, `vehicles-table`, `vehicle-row` (`data-vin`), `vehicle-select`, `vehicle-vin`, `vehicles-empty`, `vehicles-error` |
| Vehicle panel | `vehicle-panel` (`data-vin`), `vehicle-panel-name`, `vehicle-panel-vin` |
| Live status | `status-card`, `status-locked` (text `Locked`, `Unlocked` or `Unknown`), `status-battery`, `status-fuel`, `status-range`, `status-connectivity`, `status-odometer`, `status-charging`, `status-doors`, `status-engine`, `status-updated`, `status-error` |
| Remote commands | `commands-card`, `cmd-lock`, `cmd-unlock`, `cmd-progress` (`data-status`: `IDLE`, `SENDING`, `QUEUED`, `PENDING`, `SUCCEEDED`, `FAILED`; `data-type`), `cmd-status`, `cmd-message`, `cmd-error` |
| Battery health | `battery-card`, `battery-health`, `battery-range`, `battery-confidence`, `battery-degradation`, `battery-computed`, `battery-stale`, `battery-computing`, `battery-error`, `battery-not-supported` |
| Charge limits | `charge-card`, `charge-form`, `charge-ac-select`, `charge-dc-select` (option values `50` to `100`), `charge-save`, `charge-current`, `charge-result`, `charge-error`, `charge-not-supported` |
| Service requests | `service-requests-card`, `service-requests-table`, `service-request-row` (`data-request-id`, `data-status`), `service-request-status`, `service-requests-empty`, `service-requests-error` |
| Book service | `book-card`, `book-form`, `book-dealer`, `book-date`, `book-notes`, `book-submit`, `book-validation`, `book-result`, `book-result-status`, `book-error`, `service-centers-error` |
| Alerts | `alerts-card`, `alerts-table`, `alert-row` (`data-alert-id`, `data-type`), `alert-title`, `alerts-empty`, `alerts-error` |
| CRM cases | `cases-card`, `cases-table`, `case-row` (`data-case-number`), `case-subject`, `case-status`, `cases-empty`, `cases-error`, `case-form`, `case-subject-input`, `case-description-input`, `case-vin-select`, `case-submit`, `case-validation`, `case-result`, `case-error` |
| Activity log | `activity-table`, `activity-row` (`data-action`, `data-outcome`), `activity-action`, `activity-outcome`, `activity-detail`, `activity-empty`, `activity-clear` |

Activity actions (`data-action`): `SIGN_IN`, `COMMAND_LOCK`, `COMMAND_UNLOCK`, `CHARGE_LIMITS`, `BOOK_SERVICE`, `LOG_CASE`. The activity log is in the browser (sessionStorage). Sign-out clears it. The audit record is in the CRM case notes and in the care-bff logs.

## Differences from ARCHITECTURE.md

| Item | Why |
| --- | --- |
| Added `GET /care/api/vehicles/{vin}/commands/{commandId}` | The Care Console must poll the command. Section 4 has no care-bff route for it. care-bff calls vehicle `GET /internal/commands/{commandId}`, which section 4 does not list either (vehicle-service has it). |
| Added `GET` and `DELETE /care/api/session`, `GET /care/api/info` | Start-up check of the session, sign-out, and the environment badge on the sign-in page. |
| Added `serviceCenters` and `partial` to the Customer 360 | The "Book service" form needs the dealer list. `partial` tells the console to show the banner. |
| `PUT .../charge-settings` merges the body into the current settings and returns `{chargeSettings, caseNote}` | The console sends only the two limits. The answer tells the agent whether the case note was written. |
| `POST .../commands` returns `{command, caseNote}` | Same reason. |
| Code `FORBIDDEN` (403) for a non-agent sign-in | The public `Problem` code list has no code for it. |
| Variables `COOKIE_SECRET`, `COOKIE_SECURE`, `ENV_NAME`, `PART_TIMEOUT_MS`, `WRITE_TIMEOUT_MS`, `CARE_NEXT_PERCENT` | care-bff settings that section 8 does not list. |
| `GET /care/` can redirect to `/care/next/` (cookie `care_ui`); `GET /care/api/info` has `uiVersions` | The A/B test of the framework migration. Section 4 does not list Care Console 2.0 yet. |
