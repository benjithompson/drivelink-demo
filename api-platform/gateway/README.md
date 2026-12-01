# Gateway

Owner: API Platform team.

The gateway is the only entry point of a DriveLink environment. It is Kong Gateway OSS 3.9 in DB-less mode. At container start, `render.lua` makes the declarative config from [kong.template.yml](kong.template.yml) and the environment variables. Then Kong starts with that config. The rules for the routes are in [ARCHITECTURE.md](../../ARCHITECTURE.md), sections 2.1, 3, 6 and 7.4.

## Files

| File | Content |
| --- | --- |
| [Dockerfile](Dockerfile) | The image: `FROM kong:3.9`, the listeners and the start command. |
| [docker-entrypoint.sh](docker-entrypoint.sh) | Renders the config, then starts Kong. The argument `check` renders and checks the config only. |
| [render.lua](render.lua) | The template renderer (LuaJIT of the Kong image). The syntax is at the top of the file. |
| [kong.template.yml](kong.template.yml) | The services, routes, consumers and plugins. |
| `routes.d/` (in the image) | The services and routes of the add-on demos. Each add-on demo keeps them in `demos/<id>/gateway.yml`, and its compose file mounts that file here. `#@include services` and `#@include routes` in the template insert them. |
| [test/test-routing.py](test/test-routing.py) | The routing test. It uses the dummy backend [test/echo-server.py](test/echo-server.py). |

## Routes

All `/v1` routes use regex paths. The gateway does not strip the path, so the service gets the same path (`/v1/...`). The gateway sends the `Host` header of the upstream service.

| Group | Route name | Paths | Owner service | Check at the gateway |
| --- | --- | --- | --- | --- |
| — | `health` | `/v1/health` | the gateway answers | none |
| `auth` | `auth-token` | `/v1/auth/token`, `/v1/auth/refresh` | identity-service | none |
| `auth` | `me` | `/v1/me` | identity-service | JWT |
| `vehicles` | `vehicles` | `/v1/vehicles`, `/v1/vehicles/{vin}/status`, `/commands`, `/location`, `/trips`, `/v1/commands/{commandId}` | vehicle-service | JWT |
| `charging` | `charging` | `/v1/vehicles/{vin}/charge-settings`, `/climate-presets` | charging-service | JWT |
| `aftersales` | `aftersales` | `/v1/vehicles/{vin}/maintenance`, `/service-requests` | aftersales-service | JWT |
| `alerts` | `alerts` | `/v1/alerts`, `/v1/alerts/{alertId}/read` | notification-service | JWT |
| — | `care-next` | `/care/next` (prefix) | care-console-next (Care Console 2.0) | none |
| — | `care` | `/care` (prefix) | care-bff | none (CORS on) |
| — | `qe-test-data` | `/qe/test-data` (prefix) | test-data-service | key in `X-Test-Data-Key` |

`/care/next` is a longer prefix than `/care`, so Kong selects `care-next` for each path that starts with `/care/next`. All other `/care` paths, `/care/api/*` included, go to `care-bff`. Both versions of the Care Console thus use the same API and the same session cookie (path `/care`). The A/B assignment (cookie `care_ui`) is in care-bff, see [customer-care/care-bff/README.md](../../customer-care/care-bff/README.md).

`/v1/health` always gives `200 {"status":"UP","version":"1.0.0","service":"drivelink-gateway"}`.

The gateway does not route `/internal/...`. Each answer has the header `X-Gateway-Route` with the route name. Use it to see which route took a request.

## Modes

`GATEWAY_MODE` and `GATEWAY_VIRTUAL_GROUPS` select the target of each API group. A group in virtual mode goes to the mobile-api virtual service (`drivelink-proto`) at `VIRTUAL_MOBILE_API_URL`. Its route name has the suffix `-virtual` (for example `vehicles-virtual`). The gateway does not check the token on these routes, because the virtual service accepts any token.

| `GATEWAY_MODE` | `GATEWAY_VIRTUAL_GROUPS` | Result |
| --- | --- | --- |
| `services` (default) | ignored | All groups go to the services of the environment. |
| `virtual` | empty | All groups go to the virtual service. |
| `virtual` | `vehicles,charging` | `vehicles` and `charging` go to the virtual service. The other groups go to the services. |

`/v1/health`, `/care`, `/care/next` and `/qe/test-data` are the same in all modes.

The gateway does not start when the mode is not valid: an unknown mode, an unknown group, or virtual mode without `VIRTUAL_MOBILE_API_URL`. The log shows the cause. The first log line shows the mode of each group, for example:

```
render: GATEWAY_MODE=virtual groups: auth=services vehicles=virtual charging=virtual aftersales=services alerts=services (virtual service URL: set)
```

To change the mode of a running environment, start it again with the new mode (see [platform/README.md](../../platform/README.md)):

```sh
platform/bin/env up --gateway virtual --virtual-groups vehicles,charging
```

## Plugins

| Plugin | Where | Settings |
| --- | --- | --- |
| `correlation-id` | all routes | Header `X-Correlation-Id`. The gateway makes a UUID when the header is absent, and returns the header to the client. |
| `jwt` | routes with "JWT" in the route table | Consumer `drivelink-identity`, key = claim `iss` = `drivelink-identity`, HS256 with `JWT_SECRET`, checks `exp`. Header `Authorization: Bearer <token>` only. |
| `key-auth` | `qe-test-data` | Header `X-Test-Data-Key`, consumer `qe-automation`, key `TEST_DATA_KEY`. The header goes on to test-data-service. |
| `rate-limiting` | all routes | `RATE_LIMIT_PER_MINUTE` requests per minute per client IP (default 1200), local policy. `0` turns it off. |
| `cors` | `care` | Origins from `CARE_CORS_ORIGINS` (default `*`), credentials on. |
| `prometheus` | all routes | Metrics at `http://gateway:8100/metrics` on the environment network. The host does not get this port. |
| `post-function` | all routes | Adds `X-Gateway-Route`. Changes each error that the gateway makes itself into the problem shape. |
| `request-termination` | `health` | The fixed health answer. |

The rate limit uses the client IP, not the consumer. All customers share one JWT consumer (`drivelink-identity`), so a limit per consumer would be one limit for all customers. The gateway reads the client IP from `X-Forwarded-For` when the request comes from a private network (for example the tunnel). Set a higher `RATE_LIMIT_PER_MINUTE` (or `0`) for load tests.

## Errors

The gateway gives each error that it makes itself in the problem shape of the contract (`application/problem+json`). Errors from the services go to the client without a change.

| Cause | Status | `code` |
| --- | --- | --- |
| No token, bad signature, expired token, unknown issuer | 401 | `TOKEN_EXPIRED` |
| No test data key or a wrong key on `/qe/test-data` | 401 | `INVALID_CREDENTIALS` |
| No route for the path | 404 | `NOT_FOUND` |
| Rate limit | 429 | `RATE_LIMITED` |
| Service not available | 502, 503, 504 | `INTERNAL` |

Example:

```json
{"type":"https://drivelink.test/problems/token-expired","title":"Session expired","status":401,"code":"TOKEN_EXPIRED","detail":"The request has no access token.","correlationId":"71f299de-3f0f-4b0e-92d9-55761f6f4a12"}
```

## Environment variables

| Variable | Default | Use |
| --- | --- | --- |
| `GATEWAY_MODE` | `services` | `services` or `virtual`. |
| `GATEWAY_VIRTUAL_GROUPS` | empty | Comma list of `auth`, `vehicles`, `charging`, `aftersales`, `alerts`. |
| `VIRTUAL_MOBILE_API_URL` | — | Base URL of the mobile-api virtual service (https). Necessary when a group is virtual. |
| `CARE_API_MODE` | `services` | `services` or `virtual`. With `virtual`, the route `care-api-virtual` sends `/care/api` to `CARE_API_VIRTUAL_URL`. `/care` (classic files) stays on care-bff, `/care/next` on care-console-next. |
| `CARE_API_VIRTUAL_URL` | — | Base URL of the BlazeMeter virtual service `drivelink-care-api` (https). Necessary when `CARE_API_MODE=virtual`. |
| `JWT_SECRET` | — (necessary) | HS256 secret of the access tokens. |
| `TEST_DATA_KEY` | — (necessary) | Key for `/qe/test-data`. |
| `RATE_LIMIT_PER_MINUTE` | `1200` | Requests per minute per client IP. `0` turns the limit off. |
| `CARE_CORS_ORIGINS` | `*` | Comma list of the allowed origins for `/care`. |
| `IDENTITY_URL`, `VEHICLE_URL`, `CHARGING_URL`, `AFTERSALES_URL`, `NOTIFICATION_URL`, `CARE_BFF_URL`, `CARE_CONSOLE_NEXT_URL`, `TEST_DATA_URL` | `http://<service host>:8080` | Upstream URL of each service. Change them only for tests. |

## Ports

| Port in the container | Listener | Published on the host |
| --- | --- | --- |
| `8000` | Proxy (HTTP) | Yes: `GATEWAY_PORT` (default `8000`) |
| `8100` | Status and Prometheus metrics | No (the debug overlay publishes it on `7198`) |
| `8001` | Admin API, bound to `127.0.0.1` in the container | No |

## Test

The routing test needs Docker and Python 3. It builds the image, starts a dummy echo backend with the host names of all services, and starts the gateway once per mode. It uses host port `17610` by default.

```sh
api-platform/gateway/test/test-routing.py
api-platform/gateway/test/test-routing.py --no-build --case services --port 17611
```

The cases are `services`, `virtual`, `virtual-groups`, `rate-limit` and `bad-config`.

To check the config only:

```sh
docker build -t drivelink-gateway api-platform/gateway
docker run --rm -e JWT_SECRET=x -e TEST_DATA_KEY=y drivelink-gateway check
```

## Change a route

1. Change [kong.template.yml](kong.template.yml). Put each `${...}` placeholder in double quotes.
2. Add the route to the route table in this file and to `ROUTES` in [test/test-routing.py](test/test-routing.py).
3. Run the routing test.

A route of an add-on demo (Arcwell Health, Perfectum, or a new demo) goes in `demos/<id>/gateway.yml`, not in the template. That file has a `#@section services` and a `#@section routes` part, with the same syntax as the template. The compose file of the demo mounts it:

```yaml
services:
  gateway:
    volumes:
      - ../../demos/<id>/gateway.yml:/opt/drivelink-gateway/routes.d/<id>.yml:ro
    environment:
      <ID>_API_MODE: ${<ID>_API_MODE:-services}   # the variables that its #@if lines read
```
