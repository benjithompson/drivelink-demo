Owner: Quality Engineering

# Test data: data packs

This folder holds the test data tools of the environment.

| Path | Content |
| --- | --- |
| [test-data-service/](test-data-service/) | The service that makes, checks and deletes data packs. |
| [clients/datapack.py](clients/datapack.py) | A small Python client (standard library only). Copy it into your tests. |
| [clients/datapack.mjs](clients/datapack.mjs) | A small Node 22 client (no dependencies). Copy it into your tests. |

The contract is [ARCHITECTURE.md section 6](../../ARCHITECTURE.md#6-test-data-management). The terms are in [GLOSSARY.md](../../GLOSSARY.md).

## Why we use data packs

A test of one customer needs data in many places:

- Five data stores: Postgres `identity`, Postgres `vehicle`, Mongo `energy`, Postgres `aftersales` and Mongo `notifications`.
- Three upstreams: the TSP (car enrollment), the CRM (contact) and the DMS (appointments).

Some of this data comes from events. For example, the charging-service makes the charge settings of an EV when it receives `VehicleEnrolled`. Thus the data arrives some time after the first call. This is eventual consistency.

Tests change the data. A test unlocks a car, changes a charge limit or books a service. A retest on the same data does not start from the same state. Thus each test run needs new data.

A data pack solves these problems:

1. The test-data-service makes all records of a pack through the APIs of the owner services. It does not write into their databases.
2. It waits until each service has its records (the consistency check). Then it sets the pack to `READY`.
3. It gives one manifest: the users, passwords, PINs, VINs and upstream ids.
4. All records carry the pack id. One call deletes all of them in all services and upstreams (the teardown).

## Templates

| Template | Content | Typical use |
| --- | --- | --- |
| `ev-owner` | 1 customer, 1 EV (Aurora EV or Lumen EV) | API tests, mobile tests |
| `ice-owner` | 1 customer, 1 ICE car (Solace or Solace Cross) | ICE paths: no charge settings |
| `two-car-household` | 1 customer, 1 EV and 1 ICE car | Vehicle switch, list tests |
| `fleet` | `customers` customers (default 10, max 500), each with EVs | Performance tests (export as CSV) |
| `agent` | 1 care agent (role `AGENT`), no vehicles | Care Console tests |

`GET /qe/test-data/v1/templates` gives the defaults and the limits.

Each pack has random colors, nicknames, trims, odometers, battery or fuel levels, and `tripsPerVehicle` trips per car.

## The ids of a pack

| Item | Rule | Example |
| --- | --- | --- |
| Pack id | `pk-` + 6 characters | `pk-7f3k2m` |
| Email | `<packId>.u<nn>@drivelink.test` | `pk-7f3k2m.u01@drivelink.test` |
| Password | 12 characters, one value for all users of the pack | `Tb3dfXutySZ5` |
| PIN | 4 digits, one value per customer | `4821` |
| VIN | `DL` + `EV` or `GS` + `26` + the 6 pack characters in upper case + a 5-digit serial | `DLEV267F3K2M00001` |

## How to use a pack

Do these steps in each test run:

1. Create a pack. Use a `label` that says who you are and what runs (for example `api-tests run 42`).
2. Wait until the status is `READY`.
3. Use the manifest: log in with the email and password, use the VIN and the PIN.
4. Delete the pack at the end, also when the test fails.

If you forget step 4, the pack expires after `ttlMinutes` (default 120). A background job then deletes it.

The base URL is the gateway of your environment, plus `/qe/test-data/v1`. Each call needs the header `X-Test-Data-Key`.

### With curl

```sh
B=http://localhost:8000/qe/test-data/v1
K='X-Test-Data-Key: dev-test-data-key'

# 1 and 2: create the pack and wait until it is READY (max 60 s)
curl -s -X POST "$B/packs?wait=true" -H "$K" -H 'Content-Type: application/json' \
  -d '{"template":"ev-owner","tripsPerVehicle":5,"ttlMinutes":120,"label":"manual test"}'

# Or: create, then poll the status
curl -s -X POST "$B/packs" -H "$K" -H 'Content-Type: application/json' -d '{"template":"fleet","customers":200}'
curl -s "$B/packs/pk-7f3k2m" -H "$K"

# Check that each service has its records
curl -s "$B/packs/pk-7f3k2m/consistency" -H "$K"

# CSV for JMeter: one row per vehicle
curl -s "$B/packs/pk-7f3k2m/export.csv" -H "$K" -o users.csv

# 4: teardown
curl -s -X DELETE "$B/packs/pk-7f3k2m" -H "$K"
```

### With Python (pytest)

```python
import datapack  # copy of quality-engineering/test-data/clients/datapack.py

def test_unlock():
    with datapack.pack("ev-owner", label="api-tests unlock") as manifest:
        user = manifest["customers"][0]
        vin = user["vehicles"][0]["vin"]
        # log in with user["email"] and user["password"], send UNLOCK with user["pin"] ...
```

### With Node

```js
import * as datapack from './datapack.mjs'; // copy of quality-engineering/test-data/clients/datapack.mjs

await datapack.withPack('agent', { label: 'care-console smoke' }, async (agentPack) => {
  const { email, password } = agentPack.customers[0];
  // log in to the Care Console ...
});
```

### Performance tests

1. Create one `fleet` pack before the test: `python datapack.py create fleet --customers 200 --label perf`.
2. Export the CSV: `python datapack.py csv <packId> > users.csv`.
3. Give `users.csv` to JMeter (CSV Data Set Config). Each thread uses one row.
4. Delete the pack after the test.

## The manifest

`GET /qe/test-data/v1/packs/{packId}` gives the manifest:

```json
{
  "packId": "pk-7f3k2m",
  "template": "ev-owner",
  "status": "READY",
  "gatewayUrl": "http://localhost:8000",
  "createdAt": "2026-11-20T10:00:00Z",
  "expiresAt": "2026-11-20T12:00:00Z",
  "customers": [
    {
      "userId": "usr-9f5776ea-71f4-4b60-be4b-325081dfce02",
      "email": "pk-7f3k2m.u01@drivelink.test",
      "password": "Tb3dfXutySZ5",
      "pin": "4821",
      "name": "Liam Novak",
      "role": "CUSTOMER",
      "crmContactId": "C-usr-9f5776ea-71f4-4b60-be4b-325081dfce02",
      "vehicles": [{"vin": "DLEV267F3K2M00001", "powertrain": "EV", "model": "Aurora EV", "nickname": "Atlas"}]
    }
  ],
  "consistency": {"consistent": true, "services": {"charging": {"expected": {"chargeSettings": 1}, "ok": true}}}
}
```

## Status values

| Status | Meaning |
| --- | --- |
| `PROVISIONING` | The service makes the records. |
| `READY` | All records are in place. Use the pack. |
| `FAILED` | A step failed. The service deleted the records. The field `error` tells why. |
| `DELETING` | The teardown runs, or it must run again. |
| `DELETED` | The teardown is complete. |
| `EXPIRED` | The TTL ended. The background job deleted the records. |

## The baseline pack

The baseline pack (`baseline`) has fixed ids. They match the contract examples:

| Item | Value |
| --- | --- |
| Customer | `usr-1001`, `alex.rivera@drivelink.test` / `demo-password`, PIN `1234`, "Alex Rivera" |
| Cars | `DLEV26AURA0000101` (Aurora EV), `DLGS25SLACE000202` (Solace, ICE) |
| Agent | `agent@drivelink.test` / `care-demo` |
| Alerts | The two alerts of `listAlerts/200.default.json` |

The test-data-service makes the baseline pack on start-up when it is absent. It never expires. Manual demos and the Autonomous Testing suites use it.

Do not change the baseline pack in automated tests. If it is not correct, make it again:

```sh
curl -s -X POST http://localhost:8000/qe/test-data/v1/baseline -H 'X-Test-Data-Key: dev-test-data-key'
```

## Rules

- Use a new pack for each test run. Do not share a pack between test suites.
- Use the baseline pack only for manual demos and Autonomous Testing.
- Always delete your pack. Use `datapack.pack(...)` or `withPack(...)`, so that the teardown also runs when a test fails.
- Do not hard-code ids from a pack. Read them from the manifest.
