# DriveLink enterprise environment — architecture

This document is the shared contract between the teams. Each team owns one top-level folder. A team changes another team's folder only with a pull request that the owner team approves (see [.github/CODEOWNERS](.github/CODEOWNERS)). Terms are in [GLOSSARY.md](GLOSSARY.md).

## 1. Systems

```mermaid
flowchart LR
  app[DriveLink Android app] -->|/v1| gw
  agent[Care agent browser] -->|/care| gw
  qa[Tests and pipelines] -->|/qe| gw
  gw[API gateway<br/>Kong]
  gw --> idn[identity-service]
  gw --> veh[vehicle-service]
  gw --> chg[charging-service]
  gw --> aft[aftersales-service]
  gw --> ntf[notification-service]
  gw --> bff[care-bff + Care Console]
  gw --> tdm[test-data-service]
  gw -.virtual mode.-> mvs[(mobile-api<br/>virtual service)]
  idn --> crm[(CRM<br/>upstream)]
  veh --> tsp[(Telematics TSP<br/>upstream)]
  chg --> tsp
  aft --> dms[(Dealer DMS SOAP<br/>upstream)]
  bff --> crm
  bff -.in development.-> bis[(battery-insights-service<br/>stand-in only)]
  bus{{Kafka event bus}}
  idn & veh & chg & aft --> bus --> chg & aft & ntf
```

| Team (folder) | Component | Language | Data store | Calls |
| --- | --- | --- | --- | --- |
| Mobile Apps ([mobile/](mobile/)) | DriveLink Android app | Kotlin | — | gateway `/v1` |
| API Platform ([api-platform/](api-platform/)) | `gateway` (Kong 3, DB-less) and the public mobile API contract | Kong config | — | all services, mobile-api virtual service |
| Identity & Access ([identity/](identity/)) | `identity-service` | Node.js 22, Fastify | Postgres `identity`, Redis db 0 | CRM |
| Connected Vehicle ([connected-vehicle/](connected-vehicle/)) | `vehicle-service` | Node.js 22, Fastify | Postgres `vehicle`, Redis db 1 | TSP |
| Energy & Charging ([energy/](energy/)) | `charging-service` | Python 3.12, FastAPI | Mongo `energy` | TSP |
| Aftersales ([aftersales/](aftersales/)) | `aftersales-service` | Python 3.12, FastAPI | Postgres `aftersales` | DMS |
| Notifications ([notifications/](notifications/)) | `notification-service` | Node.js 22, Fastify | Mongo `notifications` | — |
| Customer Care ([customer-care/](customer-care/)) | `care-bff` and the Care Console web app | Node.js 22, vanilla JS | — | identity, vehicle, charging, aftersales, notification, battery-insights, CRM |
| Vehicle Data ([vehicle-data/](vehicle-data/)) | `battery-insights-service`: **in development**. Only its contract exists. | — | — | — |
| Quality Engineering ([quality-engineering/](quality-engineering/)) | `test-data-service`, `upstream-sim`, virtual services, API tests, performance tests, end-to-end tests | Python 3.12 | Postgres `tdm` | all services, TSP, CRM |
| Platform Engineering ([platform/](platform/)) | Environments (Docker Compose), data stores, event bus, tunnel | Compose | — | — |

Upstream systems belong to other companies or other business units. No test environment has the real ones. The environment always uses a stand-in at that seam: a BlazeMeter virtual service (mode `virtual`) or `upstream-sim` (mode `local`).

| Upstream | Owner (fictional) | Protocol | Consumer |
| --- | --- | --- | --- |
| TSP — Telematics Service Provider | Telematics vendor | REST/JSON | vehicle-service, charging-service |
| CRM | Sales and marketing SaaS | REST/JSON | identity-service, care-bff |
| DMS — Dealer Management System | Dealer network | SOAP 1.1/XML | aftersales-service |

## 2. Common rules for every service

- Listen on port `8080` in the container. Read all settings from environment variables (section 8).
- `GET /healthz` → `200 {"status":"UP","service":"<name>","version":"<semver>","dependencies":{"postgres":"UP",...}}`. Return `503` with `"status":"DOWN"` when a required dependency is down.
- Errors use the RFC 9457 problem shape of the public contract (`Problem` in [api-platform/contracts/mobile-api/openapi.yaml](api-platform/contracts/mobile-api/openapi.yaml)): `{"type","title","status","code","detail","correlationId"}` with content type `application/problem+json`.
- Read `X-Correlation-Id` from the request (make one if absent), log it, send it on every outbound call and every event, and return it in the response header.
- Forward `X-Scenario` unchanged to every upstream call. This lets a test select an upstream failure (for example `vehicle-offline`) end to end.
- Log one JSON line per request to stdout: `ts, level, service, correlationId, method, path, status, ms`.
- Each service runs its own schema migrations on start-up (idempotent SQL files or index creation in its own folder).
- Each service has a `Dockerfile` in its own folder. The build context is the service folder only. No shared code between teams.
- Each service has its own tests (`npm test` or `pytest`) and a `README.md` that starts with `Owner: <team>`.
- Each service has an `openapi.yaml` for its internal API.

### 2.1 Authentication

- `identity-service` issues access tokens: JWT, HS256, secret `JWT_SECRET`. Claims: `iss="drivelink-identity"`, `aud="drivelink"`, `sub=<userId>`, `email`, `name`, `role` (`CUSTOMER` or `AGENT`), `exp` (`now+3600`), `iat`, `jti`.
- The gateway verifies the signature and `exp` on all `/v1` routes except `/v1/health`, `/v1/auth/token` and `/v1/auth/refresh`.
- Each service verifies the token again with `JWT_SECRET` (defense in depth) and uses `sub` as the user id. A missing or bad token → `401` problem, code `TOKEN_EXPIRED`.
- Internal endpoints (`/internal/...`) are not routed by the gateway. They are reachable only on the environment network. Callers send `X-Caller: <service-name>`; an agent action also sends `X-Actor: <agent userId>`.

### 2.2 Test data hooks

Every service that stores data has test data hooks. They are on only when `TEST_DATA_ENABLED=true` (never in production), and they require the header `X-Test-Data-Key: <TEST_DATA_KEY>` (else `403`).

- Each row or document that a data pack creates carries `data_pack_id` (`dataPackId` in Mongo). Rows that a pack did not create have `NULL`.
- The provisioning call sends `X-Data-Pack-Id`. A service copies the value into each event envelope (`dataPackId`). A consumer copies it into the rows it derives from that event.
- `GET /internal/test-data/packs/{packId}` → `200 {"packId","service","counts":{"<entity>":n,...}}`.
- `DELETE /internal/test-data/packs/{packId}` → `200 {"packId","service","deleted":{"<entity>":n,...}}`. It also removes the upstream records that the service created (TSP enrollment, CRM contact).

## 3. Public mobile API (`/v1`)

The contract is [api-platform/contracts/mobile-api/openapi.yaml](api-platform/contracts/mobile-api/openapi.yaml). Response bodies must match its schemas. The named examples in `examples/` show the shape. The gateway routes each operation to one owner service. The service implements the same path (`/v1/...`).

| Path | Operation(s) | Owner service |
| --- | --- | --- |
| `/v1/health` | getHealth | gateway (fixed answer) |
| `/v1/auth/token`, `/v1/auth/refresh`, `/v1/me` | createToken, refreshToken, getMe | identity-service |
| `/v1/vehicles` | listVehicles | vehicle-service |
| `/v1/vehicles/{vin}/status`, `/commands`, `/location`, `/trips` | getVehicleStatus, sendCommand, getVehicleLocation, listTrips | vehicle-service |
| `/v1/commands/{commandId}` | getCommand | vehicle-service |
| `/v1/vehicles/{vin}/charge-settings`, `/climate-presets` | get/updateChargeSettings, get/updateClimatePresets | charging-service |
| `/v1/vehicles/{vin}/maintenance`, `/service-requests` | getMaintenance, createServiceRequest | aftersales-service |
| `/v1/alerts`, `/v1/alerts/{alertId}/read` | listAlerts, markAlertRead | notification-service |

- A service returns `404 NOT_FOUND` for a VIN that the caller does not own. Ownership comes from `vehicle-service` (synchronous check) or from the local owner projection that the service keeps from `VehicleEnrolled` events (charging, aftersales).
- `sendCommand` checks that `pin` is 4 digits and equals the user's PIN (`identity` stores it; the vehicle-service gets it in the internal user lookup). Wrong PIN → `403 INVALID_PIN`.
- Command polling: the server counts polls. The app may still send `X-Poll-Attempt`; the server ignores it.

## 4. Internal APIs

All internal APIs are JSON. Paths are relative to the service base URL.

### identity-service

| Method and path | Body / result |
| --- | --- |
| `POST /internal/customers` | `{email,password,name,pin?,role?,units?,phone?,tier?}` → `201 {userId,email,name,role,crmContactId}`. Creates the user (bcrypt password), creates the CRM contact (`POST /crm/v2/contacts`, `externalId=userId`), stores `crm_contact_id`, publishes `CustomerRegistered`. A CRM failure → `502`, and no user remains (compensating delete). Duplicate email → `409`. |
| `GET /internal/customers?email=&q=` | Search by exact email or by text in name/email (max 25). `[{userId,email,name,role,crmContactId,createdAt}]` |
| `GET /internal/customers/{userId}` | One customer, plus `pin` only when `X-Caller: vehicle-service`. |
| `DELETE /internal/customers/{userId}` | Deletes the user and its CRM contact. Publishes `CustomerDeleted`. |

User ids: `usr-<uuid>`. The baseline user has the fixed id `usr-1001`.

### vehicle-service

| Method and path | Body / result |
| --- | --- |
| `POST /internal/vehicles` | `{vin,ownerUserId,model,trim,year,color,powertrain,nickname,imageKey,initialState?:{locked,batteryPct,rangeMi,fuelPct,odometerMi,lat,lon},trips?:n}` → `201` vehicle. Enrolls the car at the TSP (`POST /tsp/v1/enrollments`), stores the registry row, makes `trips` synthetic trips, publishes `VehicleEnrolled`. |
| `GET /internal/vehicles?ownerUserId=` | Vehicles of a user (registry data). |
| `GET /internal/vehicles/{vin}` | One vehicle with `ownerUserId`. |
| `GET /internal/vehicles/{vin}/status` | Same body as the public status. |
| `POST /internal/vehicles/{vin}/commands` | `{type}` with `X-Actor`. Agent command; no PIN. Same result as the public call. |
| `GET /internal/vehicles/{vin}/commands?limit=` | Command history (audit), newest first. |
| `GET /internal/commands/{commandId}` | Poll an agent command. Same poll logic as the public `getCommand`, without the ownership check. |
| `DELETE /internal/vehicles/{vin}` | Unenrolls at the TSP, deletes the car, publishes `VehicleUnenrolled`. |

### battery-insights-service (in development)

Owner: Vehicle Data. The service is not built and no environment runs it. Its contract comes first: [vehicle-data/contracts/battery-insights/openapi.yaml](vehicle-data/contracts/battery-insights/openapi.yaml). A stand-in answers for it in every environment (section 7.4).

| Method and path | Body / result |
| --- | --- |
| `GET /internal/vehicles/{vin}/battery-insights` | `200` `{vin, status: READY, stateOfHealthPct, fullChargeRangeMi, rangeConfidence, degradationPctPerYear, computedAt, modelVersion}`. `202` `{vin, status: COMPUTING, retryAfterS}` when the values are not ready. `404` for a car that is not an EV. |

The stand-ins act on `X-Scenario`: `insights-unavailable` (`503`), `insights-slow` (4 to 8 s), `insights-not-ready` (`202`), `insights-bad-data` (values that are not possible: health 112 %, range -12 mi), `insights-v2-preview` (the planned version 2 with renamed fields). A consumer must check each value against the contract before it uses it.

### charging-service

| Method and path | Body / result |
| --- | --- |
| `GET`/`PUT /internal/vehicles/{vin}/charge-settings` | Same bodies as the public API. `PUT` sends the new limits to the TSP (`PUT /tsp/v1/vehicles/{vin}/charge-limits`). |

The service creates the climate presets of every car (ICE cars use remote start with climate) and the charge settings of an EV or HYBRID when it receives `VehicleEnrolled` (seed values: AC 80 %, DC 90 %, body of `getChargeSettings/200.default.json`; presets of `getClimatePresets/200.default.json`). An ICE car has no charge settings (`404`, as `getChargeSettings/404.ice-no-charging.json`).

### aftersales-service

| Method and path | Body / result |
| --- | --- |
| `GET /internal/vehicles/{vin}/service-requests` | `[{requestId,vin,status,serviceCenterId,preferredDate,dmsAppointmentId,createdAt,channel}]` |
| `POST /internal/vehicles/{vin}/service-requests` | Same body as the public call, with `X-Actor`. `channel="CARE"`. |
| `GET /internal/service-centers` | List of dealers (from DMS `GetDealer`, cached). |

The service creates the maintenance record of a car when it receives `VehicleEnrolled` (odometer from the event, plan from `getMaintenance/200.default.json` or `200.default-ice.json`). `createServiceRequest` stores the request (`REQUESTED`), calls DMS `BookAppointment`, then sets `CONFIRMED` (with `dmsAppointmentId`) or `DECLINED` (SOAP fault), and publishes `ServiceRequestConfirmed` or `ServiceRequestDeclined`. The public answer is `201 {requestId,status}` after the DMS call.

### notification-service

| Method and path | Body / result |
| --- | --- |
| `GET /internal/alerts?userId=&vin=` | Alerts, newest first, same shape as the public API plus `userId`. |

Event to alert rules:

| Event | Alert |
| --- | --- |
| `VehicleEnrolled` | none |
| `CommandCompleted`, type `UNLOCK`, `SUCCEEDED` | `DOOR_UNLOCKED`, `INFO`, title "Vehicle unlocked", body "<nickname> was unlocked." |
| `CommandCompleted`, `FAILED`, reason `DOOR_OPEN` | `DOOR_OPEN`, `WARN`, title "Command failed", body "<nickname>: a door is open." Other failures make no alert. |
| `ServiceRequestConfirmed` | `SERVICE_DUE`, `INFO`, title "Service appointment confirmed", body "<date> at <dealer>." |
| `CustomerDeleted`, `VehicleUnenrolled` | delete the alerts of that user or VIN |

The baseline pack also gets the two alerts of `listAlerts/200.default.json` (seeded by test-data-service through `POST /internal/test-data/alerts`, a test data hook: `{userId,vin,type,severity,title,body,createdAt,read}`).

### care-bff (served under `/care` by the gateway)

| Method and path | Result |
| --- | --- |
| `POST /care/api/session` | `{email,password}` → calls identity `POST /v1/auth/token`; accepts only `role=AGENT`; sets an HttpOnly cookie. |
| `GET /care/api/customers?q=` | Search: identity search, or vehicle lookup when `q` is a VIN. |
| `GET /care/api/customers/{userId}` | Customer 360: identity user + CRM contact + vehicles + per-vehicle live status, charge settings, service requests, battery insights (EV only) + alerts + CRM cases. A failed part is returned as `{"error": "..."}` in its slot; the page still renders. care-bff checks the battery insights against their contract: an answer with a value that is not possible becomes an error slot with `invalid` (one entry per value). |
| `POST /care/api/vehicles/{vin}/commands` | Agent command (vehicle internal API), then a CRM case note. |
| `PUT /care/api/vehicles/{vin}/charge-settings` | Charging internal API. |
| `POST /care/api/vehicles/{vin}/service-requests` | Aftersales internal API. |
| `POST /care/api/customers/{userId}/cases` | CRM `POST /crm/v2/cases`. |
| `GET /care/` | The Care Console single-page app. |

### test-data-service (served under `/qe/test-data` by the gateway, key auth)

See section 6.

## 5. Events

Kafka (Redpanda). JSON values. The key is the VIN or the user id. Each value is an envelope:

```json
{"eventId":"<uuid>","type":"VehicleEnrolled","version":1,"occurredAt":"<ISO-8601>","source":"vehicle-service","correlationId":"...","dataPackId":"pk-7f3k2q or null","data":{...}}
```

| Topic | Type | Producer | `data` | Consumers |
| --- | --- | --- | --- | --- |
| `identity.customer.v1` | `CustomerRegistered` | identity | `{userId,email,name,crmContactId}` | — |
| `identity.customer.v1` | `CustomerDeleted` | identity | `{userId}` | notification |
| `vehicle.lifecycle.v1` | `VehicleEnrolled` | vehicle | `{vin,ownerUserId,powertrain,model,nickname,odometerMi}` | charging, aftersales, notification |
| `vehicle.lifecycle.v1` | `VehicleUnenrolled` | vehicle | `{vin,ownerUserId}` | charging, aftersales, notification |
| `vehicle.command.v1` | `CommandCompleted` | vehicle | `{commandId,vin,ownerUserId,nickname,type,status,reason?,actor}` | notification |
| `aftersales.service-request.v1` | `ServiceRequestConfirmed` / `ServiceRequestDeclined` | aftersales | `{requestId,vin,ownerUserId,dmsAppointmentId?,date,dealerName}` | notification |
| `energy.charging.v1` | `ChargeSettingsChanged` | charging | `{vin,acTargetPct,dcTargetPct}` | — |

Each consumer uses its own consumer group (`<service-name>`), is idempotent on `eventId`, and starts from the earliest offset on first start. vehicle-service publishes `CommandCompleted` when a poll first sees a final status.

## 6. Test data management

Problem: one test needs consistent data in five data stores and three upstream systems. Each retest needs new data, because tests change state (lock state, charge limits, bookings).

Solution: `test-data-service` makes a **data pack**: a set of related records, made through each owner's own APIs, with one id. A test asks for a new pack, uses it, and deletes it.

| Endpoint | Purpose |
| --- | --- |
| `POST /qe/test-data/v1/packs` | Body `{"template":"ev-owner","customers":1,"vehiclesPerCustomer":1,"tripsPerVehicle":5,"ttlMinutes":120,"label":"<who/what>"}` → `202 {packId,status:"PROVISIONING"}`. Add `?wait=true` to get `201` with the manifest when the pack is `READY` (timeout 60 s → `504`). |
| `GET /qe/test-data/v1/packs/{packId}` | Status (`PROVISIONING`, `READY`, `FAILED`, `DELETING`, `DELETED`, `EXPIRED`) and the manifest. |
| `GET /qe/test-data/v1/packs/{packId}/consistency` | Per service: expected and actual counts. |
| `GET /qe/test-data/v1/packs/{packId}/export.csv` | One row per vehicle: `email,password,pin,userId,vin,powertrain,nickname,crmContactId,packId`. For JMeter. |
| `DELETE /qe/test-data/v1/packs/{packId}` | Teardown in all services and upstreams. |
| `GET /qe/test-data/v1/packs?status=` | List. |
| `GET /qe/test-data/v1/templates` | The templates. |

Templates: `ev-owner` (1 EV), `ice-owner` (1 ICE), `two-car-household` (1 EV + 1 ICE), `fleet` (n EVs), `agent` (one AGENT user).

Steps for one pack:
1. Make the ids. Pack id: `pk-` + 6 characters from `23456789abcdefghjkmnpqrstuvwxyz`. Email `<packId>.u<nn>@drivelink.test`. Password: one random value per pack (12 characters). PIN: random 4 digits. VIN: `DL` + `EV` or `GS` + `26` + the 6 pack characters in upper case + a 5-digit serial (17 characters).
2. Call identity `POST /internal/customers` for each customer (identity makes the CRM contact).
3. Call vehicle `POST /internal/vehicles` for each vehicle (vehicle enrolls it at the TSP and makes trips).
4. Wait until the event consumers have the derived data: poll `GET /internal/test-data/packs/{packId}` on charging (charge settings = number of EVs), aftersales (maintenance = number of vehicles), notification (≥ 0). Then set `READY`.
5. On error: set `FAILED`, run the teardown, keep the error in the pack record.

Teardown calls `DELETE /internal/test-data/packs/{packId}` on each service in reverse order. A background job expires packs after `ttlMinutes`.

The **baseline pack** (`baseline`) has fixed ids and matches the contract examples: user `usr-1001` `alex.rivera@drivelink.test` / `demo-password`, PIN `1234`, name "Alex Rivera"; cars `DLEV26AURA0000101` (Aurora EV) and `DLGS25SLACE000202` (Solace ICE); agent `agent@drivelink.test` / `care-demo`. `test-data-service` makes it on start-up when it is absent (`POST /qe/test-data/v1/baseline` makes it again). It never expires. Manual demos and the Autonomous Testing suites use it.

## 7. Upstream contracts and virtual services

Quality Engineering owns the stand-ins in [quality-engineering/virtual-services/](quality-engineering/virtual-services/). Each upstream has one contract file there. The BlazeMeter virtual service and `upstream-sim` implement the same contract. A conformance test runs against both.

### 7.1 TSP (`TSP_BASE_URL`, header `X-Tsp-Api-Key`)

| Request | Answer | State |
| --- | --- | --- |
| `POST /tsp/v1/enrollments` `{vin,powertrain,locked,batteryPct,rangeMi,fuelPct,odometerMi,lat,lon,acTargetPct,dcTargetPct}` | `201 {vin,enrollmentId:"enr-<vin>",status:"ACTIVE"}` | stores the car |
| `DELETE /tsp/v1/enrollments/{vin}` | `204` | deletes the car |
| `GET /tsp/v1/vehicles/{vin}/state` | `200 {vin,powertrain,locked,engineOn,connectivity:"ONLINE",batteryPct,rangeMi,fuelPct,odometerMi,acTargetPct,dcTargetPct,lat,lon,capturedAt}`; unknown VIN → `404` | reads |
| `POST /tsp/v1/vehicles/{vin}/commands` `{type,params?}` | `202 {tspCommandId:"tsp-<random>",vin,type,status:"QUEUED"}` | `LOCK` → locked=true, `UNLOCK` → locked=false, `START` → engineOn=true, `STOP` → engineOn=false |
| `GET /tsp/v1/commands/{tspCommandId}` with `X-Poll-Attempt: n` | `200 {tspCommandId,status,reason?}`: attempts 1–2 `PENDING`, then `SUCCEEDED` | — |
| `PUT /tsp/v1/vehicles/{vin}/charge-limits` `{acTargetPct,dcTargetPct}` | `200` same body | stores the limits |

Scenarios (`X-Scenario`): `vehicle-offline` (commands → `409 {"code":"VEHICLE_OFFLINE"}`, state `connectivity:"OFFLINE"`), `command-fails` (poll 1 `PENDING`, then `FAILED` `DOOR_OPEN`), `slow-vehicle` (`PENDING` through attempt 8; 2–3 s delay), `vehicle-asleep` (attempts 1–2 `PENDING` reason `WAKING`, 3–4 `PENDING`, then `SUCCEEDED`), `command-timeout` (always `PENDING`), `server-error` (`500`). The vehicle-service sends its own poll count as `X-Poll-Attempt`.

### 7.2 CRM (`CRM_BASE_URL`, header `Authorization: Bearer <CRM_API_TOKEN>`)

| Request | Answer |
| --- | --- |
| `POST /crm/v2/contacts` `{externalId,email,firstName,lastName,phone,tier,marketingOptIn}` | `201 {id:"C-<externalId>",externalId,email,firstName,lastName,phone,tier,lifetimeValueUsd:0,createdAt}` |
| `GET /crm/v2/contacts/{id}` | `200` contact; unknown → `404` |
| `DELETE /crm/v2/contacts/{id}` | `204` |
| `POST /crm/v2/cases` `{contactId,subject,description,channel,vin?}` | `201 {caseNumber:"CS-<digits>",contactId,subject,status:"NEW",createdAt}` |
| `GET /crm/v2/contacts/{id}/cases` | `200 [cases]` |

Scenario `crm-unavailable` → `503`.

### 7.3 DMS (`DMS_BASE_URL`, SOAP 1.1, `POST /dms/ServiceScheduling.svc`)

`SOAPAction: "urn:dms:BookAppointment"`, body element `BookAppointmentRequest` (`Vin`, `DealerCode`, `RequestedDate`, `Concern`, `CustomerRef`) → `BookAppointmentResponse` (`AppointmentId` `APT-<digits>`, `Status` `CONFIRMED`, `ScheduledDate` = `RequestedDate`, `DealerName`). Scenario `dms-no-slots` → SOAP `Fault` with `faultcode` `soap:Server` and `faultstring` `NoAvailability`.

`SOAPAction: "urn:dms:GetDealer"`, `GetDealerRequest` (`DealerCode`) → `GetDealerResponse` (`DealerCode`, `Name`, `Address`, `Phone`, `Hours`). Dealers: `sc-204` "Harborview Auto Service", `sc-311` "Northgate Motors Service", `sc-415` "Lakeside EV Center". Namespace `urn:dms:scheduling:v1`.

### 7.4 Seams and modes

| Seam | Mode `local` | Mode `virtual` | Mode `real` |
| --- | --- | --- | --- |
| Services → TSP, CRM, DMS | `upstream-sim` container | BlazeMeter virtual services `drivelink-tsp`, `drivelink-crm`, `drivelink-dms` | not available in test environments |
| Gateway → owner services (per API group) | — | `mobile-api` virtual service `drivelink-proto` (the whole `/v1` API) | the services of this environment |
| care-bff → identity, vehicle, charging, aftersales, notification (internal APIs) | — | `drivelink-identity`, `drivelink-vehicle`, `drivelink-charging`, `drivelink-aftersales`, `drivelink-notification` (`env isolate care-bff`) | the services of this environment |
| vehicle-service → identity (PIN lookup) | — | `drivelink-identity` (`env isolate vehicle-service`) | identity-service |
| Care Console → care-bff (`/care/api`) | — | `drivelink-care-api` (`env up --care-api virtual`, `env isolate care-console`, or `env isolate no-gateway`: the browser calls it directly with a token) | care-bff |
| care-bff → battery-insights-service (in development) | `upstream-sim` | `drivelink-battery-insights` (`--battery-insights virtual`, `env isolate care-bff`) | not available: the service is not built |
| test-data-service → owner services | — | none: it must write the real data stores | the services of this environment |

Each internal seam has one virtual service per API ([quality-engineering/virtual-services/internal/](quality-engineering/virtual-services/internal/)). A consumer contract suite runs against the real services and against those virtual services. `platform/bin/env isolate <part>` starts one part with a virtual service at each of its HTTP seams. Kafka events are not an HTTP seam: no virtual service stands in for them.

`CARE_API_MODE` (`services` or `virtual`) selects the target of `/care/api` at the gateway: care-bff or `drivelink-care-api` (`CARE_API_VIRTUAL_URL`). `UPSTREAM_MODE` (`local` or `virtual`) selects the upstream URLs. `BATTERY_INSIGHTS_MODE` (`local` or `virtual`, default the value of `UPSTREAM_MODE`) selects the stand-in of battery-insights-service (`BATTERY_INSIGHTS_URL`). `GATEWAY_MODE` (`services` or `virtual`) and the optional `GATEWAY_VIRTUAL_GROUPS` (for example `vehicles,charging`) select the gateway routes. In `virtual` the gateway sends `/v1` to the mobile-api virtual service and does not verify tokens on those routes (the virtual service accepts any token).

## 8. Environment variables

| Variable | Used by | Example |
| --- | --- | --- |
| `PORT` | all | `8080` |
| `JWT_SECRET` | identity, all services, gateway | `dev-only-change-me` |
| `TEST_DATA_ENABLED`, `TEST_DATA_KEY` | all services, test-data-service, gateway | `true`, `dev-test-data-key` |
| `DATABASE_URL` | identity, vehicle, aftersales, test-data | `postgres://identity_svc:identity_svc@postgres:5432/identity` |
| `MONGO_URL`, `MONGO_DB` | charging, notification | `mongodb://mongo:27017`, `energy` |
| `REDIS_URL` | identity, vehicle | `redis://redis:6379/0` |
| `KAFKA_BROKERS` | all except care-bff | `kafka:9092` |
| `TSP_BASE_URL`, `TSP_API_KEY` | vehicle, charging | `http://upstream-sim:8080` |
| `CRM_BASE_URL`, `CRM_API_TOKEN` | identity, care-bff | `http://upstream-sim:8080` |
| `DMS_BASE_URL` | aftersales | `http://upstream-sim:8080` |
| `IDENTITY_URL`, `VEHICLE_URL`, `CHARGING_URL`, `AFTERSALES_URL`, `NOTIFICATION_URL` | care-bff, test-data-service, services that call each other | `http://identity-service:8080` |
| `BATTERY_INSIGHTS_URL` | care-bff | `http://upstream-sim:8080` (a stand-in: the service is in development) |
| `GATEWAY_PUBLIC_URL` | test-data-service (in the manifest), care-bff | `http://localhost:8000` |

Service host names in the environment network: `gateway`, `identity-service`, `vehicle-service`, `charging-service`, `aftersales-service`, `notification-service`, `care-bff`, `test-data-service`, `upstream-sim`, `postgres`, `mongo`, `redis`, `kafka`.

Only the gateway publishes a host port (`GATEWAY_PORT`, default `8000`). Thus several environments can run on one host (`ENV_NAME`, see [platform/README.md](platform/README.md)). The debug overlay `compose.debug.yml` publishes the service ports.

## 9. Tests

| Test | Owner | Runs against | Data |
| --- | --- | --- | --- |
| Unit and component tests | each team | the service, with fakes or upstream-sim | in-test |
| Upstream conformance | Quality Engineering | upstream-sim and the BlazeMeter virtual services | in-test |
| Internal API conformance (consumer contract) | Quality Engineering | the real internal APIs and the internal virtual services | baseline pack |
| Isolated component tests | Customer Care (care-bff), Connected Vehicle (vehicle-service) | one part alone (`env isolate`), its neighbors virtual | the records in the virtual services; vehicle-service enrolls its own car |
| API tests (pytest) and BlazeMeter API Monitoring | Quality Engineering | gateway `/v1` | new data pack per run |
| End-to-end data-flow test | Quality Engineering | gateway, care-bff | new data pack per run |
| Care Console web tests (Selenium on Perfecto desktop browsers) | Customer Care | gateway `/care` | new `agent` + `ev-owner` pack per run |
| Mobile tests (Espresso, Appium on Perfecto devices, Autonomous Testing) | Mobile Apps | gateway `/v1`, or the mobile-api virtual service | new pack per run (Appium, Espresso); baseline pack (Autonomous Testing) |
| Performance tests (JMeter on BlazeMeter, Taurus locally) | Quality Engineering | gateway `/v1` | one `fleet` pack per run, exported as CSV |
