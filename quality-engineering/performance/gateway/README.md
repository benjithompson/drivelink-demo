# DriveLink gateway load test: customer journey

Owner: Quality Engineering. Paths on this page are relative to this folder (`quality-engineering/performance/gateway/`).

A JMeter test plan that sends app traffic to the gateway of one environment, with the real services behind it. Each thread is one customer of a new `fleet` data pack. The test [../mobile-api/](../mobile-api/) is different: it sends traffic to the mobile-api virtual service.

## What one virtual user does

The thread reads one row of the pack CSV at the start and keeps it. A thread with no row stops at once. Thus no two threads share a car.

| Transaction | Requests | Assertions | When |
| --- | --- | --- | --- |
| Sign in | `POST /v1/auth/token`, `GET /v1/me`, `GET /v1/vehicles` | `200`; `userId` and the VIN match the CSV row | once per thread |
| Refresh token | `POST /v1/auth/refresh` | `200` | every `refresh_every_s` (the token lives 3600 s) |
| Refresh status | `GET /v1/vehicles/{vin}/status` | `200`; the VIN matches | each iteration |
| Remote command | `POST /v1/vehicles/{vin}/commands`, then `GET /v1/commands/{id}` every `poll_interval_ms` until final (max `max_polls`), then the status again | `202`, `200`; the command is `SUCCEEDED`; `locked` matches the command | every `command_every` iterations |
| Charge settings | `GET /v1/vehicles/{vin}/charge-settings` | `200`; `acTargetPct` is present | each iteration, EV and HYBRID only |
| Alerts | `GET /v1/alerts` | `200`; a JSON array | each iteration |
| Think time | — | — | `think_time_ms` ± 20 % after each iteration |

The command is UNLOCK when the last status showed a locked car, else LOCK. Thus the lock state alternates, and the start state of the car does not matter. The transactions do not include the poll interval or the think time.

All requests send `X-Correlation-Id` (new for each request), `X-Client-Version` and `X-Scenario` (default `default`).

## Files

| File | Purpose |
| --- | --- |
| `customer-journey.jmx` | The JMeter test plan (JMeter 5.6.3). |
| `run-load.sh` | Makes the pack, downloads the CSV, runs JMeter or Taurus, deletes the pack. |
| `taurus-gateway.yaml` | The Taurus configuration. |
| `thresholds.yml` | The Taurus pass/fail rules. |
| `scripts/check-thresholds.py` | The same rules for a JTL file of a plain JMeter run. |
| `examples/pack-export.example.csv` | The column layout of the pack CSV, with example values. |
| `build/`, `results/` | Made by `run-load.sh`. Gitignored. `build/pack.csv` holds the pack passwords and PINs. |

## Thresholds

| Rule | Value |
| --- | --- |
| p95 of `GET /v1/vehicles/{vin}/status` | 1,500 ms or less |
| Errors, all requests | 1 % or less |

Both rules use the whole test, ramp-up included.

## JMeter properties

| Property | Default | Note |
| --- | --- | --- |
| `gateway_protocol`, `gateway_host`, `gateway_port` | `http`, `localhost`, `8000` | `run-load.sh` sets them from `GATEWAY_URL`. |
| `users`, `rampup`, `duration` | 2, 10 s, 120 s | `duration` is the total time. BlazeMeter and Taurus replace these with their load settings. |
| `think_time_ms` | 5000 | Pause after each iteration, ± 20 %. |
| `command_every` | 5 | A command at every *n*th iteration. |
| `poll_interval_ms`, `max_polls` | 1000, 15 | Command polling. |
| `refresh_every_s` | 3000 | Token refresh. |
| `data_file` | `build/pack.csv` | The pack CSV. A relative path is relative to the JMX file. |
| `scenario` | `default` | The `X-Scenario` header. |
| `connect_timeout_ms`, `response_timeout_ms` | 10000, 30000 | HTTP timeouts. |

## Run locally

Set `JMETER_HOME` to the JMeter 5.6.3 install with the BlazeMeter HTTP/2 plugin. `run-load.sh` uses `$HOME/.blazemeter-environment-manager/environments/se-demo/jmeter/jmeter-5.6.3` when `JMETER_HOME` is not set.

```sh
cd quality-engineering/performance/gateway
export JMETER_HOME=$HOME/.blazemeter-environment-manager/environments/se-demo/jmeter/jmeter-5.6.3
./run-load.sh                                         # 5 users, 5 min, JMeter non-GUI + threshold check
USERS=20 RAMPUP=60 DURATION=600 ./run-load.sh         # a larger run
./run-load.sh bzt                                     # the same with Taurus and thresholds.yml
GATEWAY_URL=http://localhost:8100 TEST_DATA_KEY=... ./run-load.sh
```

`run-load.sh` does these steps:

1. `POST /qe/test-data/v1/packs` with `{"template":"fleet","customers":<USERS>,"vehiclesPerCustomer":1,...}`. The TTL is the run time plus 60 minutes.
2. Poll `GET /qe/test-data/v1/packs/{packId}` every 2 s until `READY` (`PACK_TIMEOUT_S`, default 300 s). Stop on `FAILED`.
3. Download `GET /qe/test-data/v1/packs/{packId}/export.csv` to `build/pack.csv`.
4. Run JMeter (with an HTML report in `results/<time>/report/`) and `scripts/check-thresholds.py`, or Taurus.
5. Delete the pack. A shell trap does this also after an error or Ctrl-C. `KEEP_PACK=1` keeps the pack.

The exit code is 0 only when the run and the thresholds pass. The script sends the test data key in a header file with mode 600, not on the command line. It never prints the key.

Validate the plan with no environment (expect connection errors, not parse errors):

```sh
$JMETER_HOME/bin/jmeter -n -t customer-journey.jmx -Jusers=1 -Jduration=5 \
  -Jgateway_host=127.0.0.1 -Jgateway_port=9 -Jdata_file=$PWD/examples/pack-export.example.csv -l /tmp/check.jtl
```

## Run in BlazeMeter

The BlazeMeter test `drivelink-gateway-journey` (id 16078709, project "DriveLink" 2613758, location `us-east4-a`) runs this plan. Its main script is a Taurus file made from [blazemeter-gateway.template.yaml](blazemeter-gateway.template.yaml). Its failure criteria are the thresholds above. The first run is in the table below.

The same JMX runs in BlazeMeter with no change.

1. Make the pack and the CSV with `KEEP_PACK=1 USERS=<n> DURATION=60 ./run-load.sh`, or with the first three steps of `run-load.sh` by hand. Use a TTL that is longer than the BlazeMeter run.
2. Make a BlazeMeter test. Upload `customer-journey.jmx` and `build/pack.csv`. Rename the CSV to `pack.csv`, or set `data_file`.
3. Set the JMeter properties: `gateway_protocol=https`, `gateway_host=<public host>`, `gateway_port=443`, `data_file=pack.csv`.
4. Set the load: the number of users must not be more than the number of CSV rows. With more than one engine, BlazeMeter splits the CSV across the engines only when "Split CSV" is on. Turn it on, or each engine uses the same rows from row 1.
5. Set the failure criteria of the threshold table above.
6. After the run, delete the pack: `DELETE /qe/test-data/v1/packs/{packId}`.

### Private location (no tunnel)

The BlazeMeter test `drivelink-gateway-journey-opl` (id 16078760) runs the same plan on the private location "bzm-usage-audit-kind" (harbor `6ad4fcc1edae7c60ff0dc3f4`, workspace "Ben T"). Its agent (`crane`) runs in the kind cluster `kind-bzm-opl-test`, namespace `bzm-usage-audit`, and starts one engine pod for each engine. This is the pattern for commercial customers: the engines run inside the network of the system under test, and nothing is public.

- An engine pod reaches the gateway on the gateway IP of the kind Docker network (measured: `172.26.0.1`) and the host port of the environment (`18081` for `drivelink-vs`). Check it with `kubectl --context kind-bzm-opl-test -n bzm-usage-audit run nettest --rm -i --restart=Never --image=curlimages/curl:8.10.1 --command -- curl -s http://172.26.0.1:18081/v1/health`.
- The main script is [blazemeter-gateway.template.yaml](blazemeter-gateway.template.yaml) with `gateway_protocol: http`, `gateway_host: 172.26.0.1` and `gateway_port: 18081`.
- In the test locations, a private location id needs the prefix `harbor-` (`harbor-6ad4fcc1edae7c60ff0dc3f4=100`). Without the prefix, the start call answers 500 "Fatal Error" (measured).

Measured on 2026-11-20 against `drivelink-vs` (upstreams: the BlazeMeter virtual services), 10 users, 1 min ramp-up, 2 min hold, the same JMX and the same 10-customer pack:

| Run | Engines | Path to the gateway | Requests | Errors | p95, all (ms) | p95, vehicle status (ms) | Median, all (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `drivelink-gateway-journey` 84021922 | BlazeMeter cloud, `us-east4-a` | Internet, then the Cloudflare quick tunnel | 1,793 | 0 | 337 | 331 | 113 |
| `drivelink-gateway-journey-opl` 84022096 | Private location in kind | Kind network, no tunnel | 1,924 | 0 | 115 | 231 | 3 |

Inferred from these numbers: the tunnel and the internet path add about 110 ms to each request (the medians). The vehicle status call stays near 230 ms on the private location, because vehicle-service calls the TSP virtual service in the BlazeMeter cloud for each status. Thus the status time on the private location is the time of the system and its virtual upstream, not of the test path.

Engines in the BlazeMeter cloud must reach the gateway:

- Public: start the tunnel with `platform/bin/env expose` and use the tunnel host. The tunnel adds latency. Thus compare results only with results that used the same tunnel.
- Private location: run a BlazeMeter private location (an OPL agent) on a host that reaches the environment network. Then use the internal host name of the gateway.

The `X-Test-Data-Key` never goes to BlazeMeter. Only the CSV goes there. The CSV holds the passwords of the pack users. Those users exist only for the life of the pack.

## Limits

- One thread uses one car. Thus `USERS` is also the number of customers in the pack. The `fleet` template allows up to 500 customers.
- The thresholds include the ramp-up and the sign-in.
- The test does not check that alerts arrive. The API tests and the end-to-end tests do that.
