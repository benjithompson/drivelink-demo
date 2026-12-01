Owner: Vehicle Data team

# Vehicle Data: battery-insights-service

The Vehicle Data team calculates battery health and the full-charge range of each EV with a model. Its service, `battery-insights-service`, is **in development**. No code of the service is in this repository yet, and no environment runs it.

The team publishes the contract first: [contracts/battery-insights/openapi.yaml](contracts/battery-insights/openapi.yaml), with one example file for each answer in [contracts/battery-insights/examples/](contracts/battery-insights/examples/). Other teams build against the contract now. Until the service exists, two stand-ins answer for it:

| Stand-in | Where | Used by |
| --- | --- | --- |
| BlazeMeter virtual service `drivelink-battery-insights` | BlazeMeter cloud. Built by [quality-engineering/virtual-services/internal/build.py](../quality-engineering/virtual-services/internal/build.py) (target `battery-insights`) from the example files. | `platform/bin/env up --upstreams virtual`, `platform/bin/env isolate care-bff` |
| `upstream-sim` | A container in every environment ([quality-engineering/virtual-services/upstream-sim/](../quality-engineering/virtual-services/upstream-sim/)) | `platform/bin/env up` (mode `local`) and the pull request pipeline |

The conformance suite [quality-engineering/virtual-services/internal/conformance/test_battery_insights.py](../quality-engineering/virtual-services/internal/conformance/test_battery_insights.py) checks both stand-ins against the example files. When the service exists, the same suite checks the service.

## Why this service is in the demo

The upstream virtual services (TSP, CRM, DMS) stand in for systems that other companies own. This service shows a different case: an **internal** dependency that the consumer team does not control.

| Case | Scenario (`X-Scenario`) | What the consumer must do |
| --- | --- | --- |
| The service is not built yet | (none): the stand-in is the only implementation | Build and test the feature against the contract |
| The service is down | `insights-unavailable` | Show an error in one card. The rest of the page still shows. |
| The service is slow | `insights-slow` (4 to 8 s) | Stop waiting after its own time limit |
| No data yet for a new car | `insights-not-ready` | Show "calculating" |
| The model sends values that are not possible | `insights-bad-data` | Reject the values. Never show a negative range. |
| The owner team changes the contract | `insights-v2-preview` | The conformance suite and the consumer's checks find the change before the release |

## First consumer

care-bff adds a `batteryInsights` slot to each EV in the Customer 360 ([ARCHITECTURE.md](../ARCHITECTURE.md) section 4, care-bff). It checks every value against the contract before the Care Console shows it. Both Care Console versions show a "Battery health" card.
