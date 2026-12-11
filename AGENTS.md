# DriveLink: agent guide

DriveLink is one demo of Demo Control. This repository is **independent**: it holds the whole demo (its stack, its
tests, its diagram) and names no other demo. Demo Control (the demo-control repository, next to this one) runs it.

## The contract

`demos/drivelink/demo.json` is the manifest of this demo. It follows the contract of Demo Control: read `AGENTS.md` of demo-control
(`$DEMO_CONTROL_DIR/AGENTS.md`, else `../demo-control/AGENTS.md`) before you change the manifest, the stack or `demos/drivelink/control/`. A setting that
every demo can have goes in a standard section of the manifest, never in `demos/drivelink/control/`. Every change ends with:

```
bin/env check drivelink        # done when it reports "contract ok"
```

## Where things live

| Path | What |
| --- | --- |
| `demos/drivelink/demo.json` | The manifest (`home` is this folder): environment, 5 seams, 11 virtual services, accounts, tests, BlazeMeter, Perfecto, API Monitoring, pipelines |
| `platform/environments/` | The compose files of one environment and of the isolated services |
| `identity/`, `connected-vehicle/`, `energy/`, `aftersales/`, `notifications/`, `customer-care/`, `vehicle-data/`, `mobile/`, `api-platform/` | The services and front ends, one folder for each team |
| `quality-engineering/` | The API tests, the virtual services, the load tests and the pipeline steps of this repository |
| `demos/drivelink/control/` | The diagram, the page module (the Isolated services page, no-gateway) and the server plug-in (the isolated services) |
| `.github/workflows/` | The pipelines that a push starts (Continuous testing, Integrated environment, vs-gate). The pipelines that you start by hand are in demo-control: `drivelink-*.yml` |
| `bin/env` | The engine of Demo Control for this demo. `platform/bin/env` is the older path of the same command |

The words of this demo follow [GLOSSARY.md](GLOSSARY.md); the architecture is in [ARCHITECTURE.md](ARCHITECTURE.md).
The key files at the root (`api-key.json`, `*-token.txt`, `secrets.properties`) are gitignored: read them by key, never print them.

## New tests and pipelines: the webinar set

Build every new test, and the new CI pipeline, as a fresh copy of the nearest existing one: the same folder, structure
and manifest entry. Add `-webinar` to the end of the name of each new item: the file, the BlazeMeter test, the API
Monitoring test, the Perfecto test, the workflow file and its manifest `key`. A Python module takes `_webinar`. Add
` (webinar)` to the end of each title that people see: the `name:` of the workflow and the `title` in the manifest.

| Existing | New |
| --- | --- |
| BlazeMeter test `drivelink-api-ci` | `drivelink-api-ci-webinar` |
| `.github/workflows/continuous-testing.yml` | `.github/workflows/continuous-testing-webinar.yml` |
| `quality-engineering/api-tests/tests/test_auth.py` | `test_auth_webinar.py` |
| Title `Continuous testing` | `Continuous testing (webinar)` |

The existing tests and pipelines stay as they are: copy from them, and edit only the copy.
