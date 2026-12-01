# Quality Engineering

Owner: Quality Engineering (Test Center of Excellence).

This folder holds the shared test assets: virtual services, performance tests and API tests.

| Path | Content |
| --- | --- |
| [virtual-services/mobile-api/](virtual-services/mobile-api/) | The BlazeMeter virtual services `drivelink-proto` and `drivelink-mock` for the mobile API, the build script, the local reference mock and the smoke test. |
| [virtual-services/upstreams/](virtual-services/upstreams/) | The BlazeMeter virtual services `drivelink-tsp`, `drivelink-crm` and `drivelink-dms` for the upstreams, and their conformance suite. |
| [virtual-services/internal/](virtual-services/internal/) | One BlazeMeter virtual service for each internal API (`drivelink-identity`, `-vehicle`, `-charging`, `-aftersales`, `-notification`) and for the Care API (`drivelink-care-api`), the recorder, the build script and the consumer contract suite. |
| [performance/mobile-api/](performance/mobile-api/) | The JMeter test plan, the Taurus configurations and the thresholds for the mobile API. |
| [performance/ci/](performance/ci/) | The pipeline step that starts a BlazeMeter test (`blazemeter_load.py`). |
| [api-tests/ci/](api-tests/ci/) | The pipeline step that runs the BlazeMeter API Monitoring bucket (`api_monitoring.py`). |
| [api-tests/](api-tests/) | The pytest API tests of the gateway (`/v1`) and the shared test helpers (`testkit/`). |
| [api-tests/monitoring/](api-tests/monitoring/) | The BlazeMeter API Monitoring tests of the gateway and the sync script. |
| [e2e/](e2e/) | The end-to-end data-flow tests: app, Care Console and test-data-service. |
| [performance/gateway/](performance/gateway/) | The JMeter customer journey through the gateway, with a `fleet` data pack per run. |

The virtual services serve the contract of the API Platform team: [api-platform/contracts/mobile-api/](../api-platform/contracts/mobile-api/).

## API tests

[api-tests/](api-tests/) holds the pytest tests of the public mobile API. They send requests to the gateway of one environment (`GATEWAY_URL`). Each response body must match its schema in the contract. Each pytest process makes its own data packs and deletes them at the end. Thus several runs, and several pytest-xdist workers, can use one environment at the same time. The tests cover sign-in, the vehicle reads, ownership, commands, the scenarios of the upstream stand-ins, charge limits, service requests, alerts and the correlation id.

```sh
cd quality-engineering/api-tests && pip install -r requirements.txt && pytest -n 4 --junitxml=results/junit.xml
```

## API Monitoring of the gateway

[api-tests/monitoring/](api-tests/monitoring/) holds two BlazeMeter API Monitoring tests as JSON files: "Gateway health" (every 5 min) and "DriveLink journey (gateway)" (every 15 min). Each journey run makes its own data pack and deletes it. `sync.py` loads the files into a bucket with the REST API. The gateway must have a public URL (`platform/bin/env expose`).

## End-to-end tests

[e2e/](e2e/) holds the data-flow tests. A customer action in the app must show in the Care Console, and an agent action must show in the app. The teardown of a data pack must remove every record. Two packs must never see each other's data.

## Gateway load test

[performance/gateway/](performance/gateway/) holds the JMeter plan `customer-journey.jmx`. `run-load.sh` makes a `fleet` pack with one customer per thread, downloads its CSV, runs JMeter or Taurus with the thresholds, and deletes the pack. The same plan runs in BlazeMeter with the CSV.
