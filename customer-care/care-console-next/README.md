Owner: Customer Care team (Care Console 2.0 squad)

# Care Console 2.0 (next)

Care Console 2.0 is the new implementation of the Care Console. It uses React 18, Vite and TypeScript. It replaces Care Console 1.x (classic), the vanilla JS app in [../care-bff/public/](../care-bff/public/). During the migration, the two versions run side by side. The terms are in [GLOSSARY.md](../../GLOSSARY.md).

| Item | Classic | Next |
| --- | --- | --- |
| URL | `/care/` | `/care/next/` |
| Served by | `care-bff` | `care-console-next` (this folder, nginx) |
| API | `care-bff` at `/care/api/*` | the same; or the Care API virtual service directly, in the demo with no gateway (see [Runtime settings](#runtime-settings)) |
| Session | cookie `care_session`, path `/care` | the same cookie: an agent who signs in to one version is signed in to the other |
| Layout | left navigation, dense tables | top navigation bar, cards, tabs, a modal for "Book service", toasts for results |
| Test attributes | `data-testid` | `data-qa` (other names, see below) |
| Version label | footer: "Care Console 1.x (classic)" | footer: "Care Console 2.0 (next)" |

The labels that a person reads are the same in both versions: "Sign in", "Email", "Password", "Search", "Unlock", "Lock", "Locked", "Unlocked", "AC limit", "DC limit", "Save limits", "Book service", "Log a case", "Subject", "Description", "Log case", "Sign out". Thus a plain-language test runs on both versions. A locator test for classic does not run on next. See [../tests/ab-comparison/README.md](../tests/ab-comparison/README.md).

## Features

- Sign-in. Only an agent can sign in. A 403 shows "This account is not an agent account."
- Customer search by name, email or VIN. The results are cards.
- Customer 360: a header band with the name, the CRM tier, the lifetime value and four counters. The vehicles are tiles. The selected vehicle has three tabs:
  - "Status and commands": live status, "Unlock" and "Lock" with a command progress tracker (Sending, Queued, Pending, Succeeded or Failed).
  - "Charging": AC limit and DC limit as radio groups (50 % to 100 %), "Save limits". An ICE car shows "This vehicle has no charging (ICE)."
  - "Service": the service requests and the "Book service" button. The button opens a modal dialog (dealer, preferred date, notes, "Confirm booking").
- A side column: "Profile and CRM", "Alerts", "CRM cases" with the "Log a case" form.
- Activity log: a timeline of the agent actions of this browser tab (sessionStorage key `careNext.activity`). Sign-out clears it.
- Partial failure: a failed part of the Customer 360 shows "Unavailable: <reason>" in its panel. A banner says that some parts are unavailable. The page never goes blank.
- Each result shows in its panel and as a toast at the bottom right.
- Scenario test hook: `?scenario=<name>` sends `X-Scenario: <name>` on each API call, as in classic (sessionStorage key `care.scenario`). The top bar shows an orange "Scenario" pill.
- "Switch to classic" in the footer opens `/care/?ui=classic`.

Accessibility: each field has a label, each panel is a region with a heading, the tabs use the WAI-ARIA tabs pattern, the dialog has `role="dialog"` and `aria-modal`, Escape closes it, and results use `role="status"` or `role="alert"`. The layout works at 1280 px and at 1920 px.

## Run and test

```sh
npm ci
npm test            # Vitest + React Testing Library, 27 tests
npm run typecheck   # tsc --noEmit
npm run build       # dist/ with the base path /care/next/
```

Dev server with hot reload on <http://localhost:17108/care/next/>. Vite sends `/care/api` to care-bff:

```sh
# care-bff with fake services (in ../care-bff: npm run dev) on port 17106, the default target:
npm run dev
# or the gateway of an environment:
CARE_API_TARGET=http://localhost:18080 npm run dev
```

Sign in as `agent@drivelink.test` with the password `care-demo`.

## Runtime settings

`index.html` loads `/care/next/config.js` before the app. The file sets `window.__CARE_CONFIG__`. The code is in [src/api/config.ts](src/api/config.ts) and [src/api/client.ts](src/api/client.ts).

| Setting | Default ([public/config.js](public/config.js)) | Demo with no gateway |
| --- | --- | --- |
| `apiBase` | `/care/api/` on the same origin (`VITE_CARE_API_BASE` at build time can change it) | `<Care API virtual service>/care/api/` |
| `auth` | `cookie`: the HttpOnly cookie `care_session`; the code never sees it | `token`: sign-in returns `token`. The console keeps it in sessionStorage (`careNext.token`, this tab only) and sends `Authorization: Bearer <token>`. It sends no cookie (`credentials: 'omit'`). Sign-out and a `401` remove the token. |
| Footer | "care-bff <version>" and "Switch to classic" | "Care API: direct, <environment>". No "Switch to classic": no classic console runs. |

Why a token: the browser does not send a `SameSite=Lax` cookie to another origin, so a cookie session cannot work when the console calls the virtual service directly. The virtual service `drivelink-care-api` answers the CORS preflight and accepts the cookie or the token ([quality-engineering/virtual-services/internal/](../../quality-engineering/virtual-services/internal/README.md)). care-bff has no token mode.

At container start, [nginx/40-care-api-direct.sh](nginx/40-care-api-direct.sh) reads `CARE_API_DIRECT_URL`. When it is set, nginx serves a `config.js` with that API address and `auth: "token"`, adds the origin of that address to the CSP `connect-src`, and redirects `/` to `/care/next/`. nginx forwards no API call. `platform/bin/env isolate no-gateway` sets the variable. The URL is never printed.

## Docker

The [Dockerfile](Dockerfile) has two stages:

1. `node:22-alpine`: `npm ci`, type check, Vite build.
2. `nginxinc/nginx-unprivileged:1.27-alpine`: serves `dist/` at `/care/next/`. It runs as the non-root user `nginx` (uid 101) on port `8080`.

```sh
docker build -t care-console-next .
docker run --rm -p 8080:8080 care-console-next
```

The nginx configuration is in [nginx/default.conf](nginx/default.conf):

| Request | Result |
| --- | --- |
| `GET /healthz` | `200 {"status":"UP","service":"care-console-next","version":"2.0.0","dependencies":{}}` |
| `GET /care/next` | `302` to `/care/next/` |
| `GET /care/next/assets/*` | The hashed build files, cached for one year. |
| `GET /care/next/config.js` | The [runtime settings](#runtime-settings). `no-store` when `CARE_API_DIRECT_URL` is set. |
| `GET /care/next/<any other path>` | The file, or `index.html` (SPA fallback). `no-cache`. |
| `GET /care/next/?ui=classic` | Sets `care_ui=classic` (path `/care`, 30 days) and redirects to `/care/`. |
| `GET /care/next/?ui=next` | Sets `care_ui=next` and redirects to `/care/next/`. |
| `GET /` | `302` to `/care/next/`, only when `CARE_API_DIRECT_URL` is set. Else `404`. |
| Other paths | `404` |

Each answer has `Content-Security-Policy`, `X-Content-Type-Options` and `Referrer-Policy`. The redirects are relative, so the browser keeps the host and the port of the gateway.

In an environment, the gateway routes `/care/next` to this container (route `care-next`, see [api-platform/gateway/README.md](../../api-platform/gateway/README.md)). The A/B assignment of `/care/` is in care-bff, see [../care-bff/README.md](../care-bff/README.md).

## Test attributes (`data-qa`)

The names are different from the classic `data-testid` values on purpose. Rows and cards also have data attributes: `data-customer`, `data-vehicle-vin`, `data-request`, `data-state`, `data-alert`, `data-kind`, `data-case`, `data-act`, `data-result`, `data-command`.

| Screen | Names |
| --- | --- |
| Shell | `console-root` (`data-ui="next"`), `top-bar`, `brand-home`, `topnav-find`, `topnav-current-customer`, `topnav-activity`, `topnav-activity-count`, `env-pill`, `scenario-pill`, `agent-chip`, `agent-display-name`, `logout-btn`, `app-footer`, `build-label`, `switch-classic`, `toast-stack`, `toast` (`data-kind`) |
| Sign-in | `login-card`, `login-form`, `login-email-field`, `login-password-field`, `login-submit-btn`, `login-error-msg` |
| Customer search | `customer-lookup-form`, `customer-lookup-field`, `customer-lookup-btn`, `lookup-results`, `lookup-hint`, `lookup-busy`, `lookup-failure`, `lookup-no-match`, `lookup-count`, `lookup-card` (`data-customer`), `lookup-card-open`, `lookup-card-mail`, `lookup-card-vin` |
| Customer 360 head | `c360-page`, `c360-hero`, `c360-title`, `c360-mail`, `c360-uid`, `tier-badge`, `ltv-value`, `kpi-vehicles`, `kpi-open-cases`, `kpi-unread-alerts`, `kpi-service-requests`, `c360-refresh-btn`, `c360-loading`, `c360-load-error`, `c360-retry-btn`, `c360-refresh-error`, `degraded-notice` |
| Profile and CRM | `profile-panel`, `profile-phone`, `crm-id`, `profile-failure`, `crm-failure` |
| Vehicles | `fleet-panel`, `vehicle-tile` (`data-vehicle-vin`), `vehicle-tile-vin`, `fleet-none`, `fleet-failure` |
| Vehicle workspace | `vehicle-workspace` (`data-vehicle-vin`), `workspace-title`, `workspace-vin`, `tab-status`, `tab-charging`, `tab-service` |
| Live status | `live-status`, `lock-hero`, `lock-state` (text `Locked`, `Unlocked` or `Unknown`), `live-battery`, `live-fuel`, `live-range`, `live-connectivity`, `live-odometer`, `live-charging`, `live-doors`, `live-engine`, `live-updated`, `live-status-failure` |
| Remote commands | `remote-commands`, `unlock-action`, `lock-action`, `command-tracker` (`data-state`: `IDLE`, `SENDING`, `QUEUED`, `PENDING`, `SUCCEEDED`, `FAILED`; `data-command`), `command-state`, `command-note`, `command-failure` |
| Battery health (tab "Status and commands") | `battery-health` (the section), `battery-soh`, `battery-range`, `battery-confidence`, `battery-degradation`, `battery-computed`, `battery-stale`, `battery-computing`, `battery-failure`, `battery-not-supported` |
| Charge limits | `charging-editor`, `charging-form`, `ac-limit-group`, `dc-limit-group` (radio values `50` to `100`), `charging-save-btn`, `charging-saved-now`, `charging-saved-msg`, `charging-error-msg`, `charging-failure`, `charging-unsupported` |
| Service | `service-section`, `open-booking-btn`, `booking-outcome`, `booking-outcome-state`, `service-request-card` (`data-request`, `data-state`), `service-request-state`, `service-requests-none`, `service-requests-failure`, `dealers-failure` |
| Book service dialog | `booking-dialog`, `booking-dialog-close`, `booking-form`, `booking-dealer-field`, `booking-date-field`, `booking-notes-field`, `booking-error-msg`, `booking-cancel-btn`, `booking-confirm-btn` |
| Alerts | `alerts-panel`, `alert-item` (`data-alert`, `data-kind`), `alert-item-title`, `alerts-none`, `alerts-failure` |
| CRM cases | `crm-cases-panel`, `new-case-form`, `new-case-subject`, `new-case-vehicle`, `new-case-details`, `new-case-invalid`, `new-case-submit`, `new-case-done`, `new-case-error`, `case-item` (`data-case`), `case-item-subject`, `case-item-state`, `crm-cases-none`, `crm-cases-failure` |
| Activity log | `timeline`, `timeline-entry` (`data-act`, `data-result`), `timeline-entry-action`, `timeline-entry-result`, `timeline-entry-detail`, `timeline-empty`, `timeline-clear-btn` |

Activity actions (`data-act`): `SIGN_IN`, `COMMAND_LOCK`, `COMMAND_UNLOCK`, `CHARGE_LIMITS`, `BOOK_SERVICE`, `LOG_CASE`.

## Files

| Path | Content |
| --- | --- |
| [src/api/](src/api/) | The care-bff client and the API types. |
| [src/lib/](src/lib/) | The router (base path `/care/next/`), the session context, formatting, the activity log, the scenario hook. |
| [src/components/](src/components/) | Top navigation, footer, panel, pill, tabs, modal, toasts. |
| [src/pages/](src/pages/) | Sign-in, customer search, Customer 360 (and its parts in `customer/`), activity log. |
| [nginx/](nginx/) | The nginx configuration of the image. |

Each component has its own CSS module (`*.module.css`). The design tokens are in [src/styles/global.css](src/styles/global.css).
