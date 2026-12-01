# Glossary

One word for each meaning. Use these terms in code, tests, docs and commit messages.

| Term | Meaning | Not |
| --- | --- | --- |
| **Team folder** | A top-level folder of this repository. One team owns it. See [ARCHITECTURE.md](ARCHITECTURE.md). | "module", "package" |
| **Service** | A program that one team owns and runs in a container, for example `vehicle-service`. | "microservice" in docs (the same thing; use "service") |
| **Upstream** | A system that a service calls and that no DriveLink team owns: TSP, CRM, DMS. | "third party", "external API" |
| **Seam** | A network connection between two parts where a stand-in can replace the real part. | "boundary", "integration point" |
| **Virtual service** | A BlazeMeter Service Virtualization stand-in that runs in the BlazeMeter cloud. Examples: `drivelink-tsp`, `drivelink-proto`, `drivelink-identity`. | "mock" for the cloud stand-in |
| **upstream-sim** | The local stand-in for all upstreams, and for battery-insights-service. It runs as a container in the environment. It has the same contract as the virtual services. | "stub server" |
| **Service in development** | An internal service whose owner team publishes the contract before the code. No environment runs it; a stand-in answers for it. Example: `battery-insights-service` ([vehicle-data/](vehicle-data/)). | "mock service", "fake service" |
| **Isolated part** | One part that runs alone, with a virtual service at each of its HTTP seams. `platform/bin/env isolate` starts one. | "mocked environment" |
| **Mode** | The selection of stand-ins for an environment: `UPSTREAM_MODE`, `GATEWAY_MODE`, `CARE_API_MODE`, `BATTERY_INSIGHTS_MODE`, and the seam options of each add-on demo (demo.json `env.seams`). | "profile" (that word is for the app endpoint profiles) |
| **Environment** | One running copy of the gateway, the services, the data stores and the event bus. `ENV_NAME` names it. | "stack", "cluster" |
| **Gateway** | The Kong API gateway. The only entry point of an environment. | "proxy", "edge" |
| **Data pack** | A set of related test records in all data stores and upstreams, made by `test-data-service`, with one id (`pk-xxxxxx`). | "test data set", "fixture" |
| **Baseline pack** | The data pack with id `baseline`. It has fixed ids that match the contract examples. It never expires. | "seed data", "golden data" |
| **Template** | The shape of a data pack, for example `ev-owner` or `fleet`. | "profile", "recipe" |
| **Manifest** | The list of records in a data pack: users, passwords, PINs, VINs and upstream ids. | — |
| **Demo manifest** | The `demo.json` file of a demo. Demo Control reads it. | "manifest" alone |
| **Teardown** | Deletion of all records of a data pack in all services and upstreams. | "cleanup" |
| **Consistency check** | A check that each service has the records of a data pack that it must have. Some records come from events, so they arrive later. | — |
| **Test data hook** | An internal endpoint, off in production, that reports or deletes the records of a data pack. | "backdoor" |
| **Scenario** | The value of the `X-Scenario` header. It selects the behavior of a stand-in, for example `vehicle-offline`. | "mode" |
| **Perfecto scenario** | A plain-language AI test in Perforce Autonomous Testing. | "scenario" alone |
| **Demo Control** | The local web page and environment engine that run every demo (the `demo-control` repository). | "DriveLink Control", "the manager" |
| **Base demo** | The demo that every environment contains: DriveLink. | — |
| **Add-on demo** | A demo that runs inside a DriveLink environment and that you turn on or off: Arcwell Health, Perfectum. | "second app" |
| **Demo App** | A client app of a demo that is a separate project, for example the Web Demo App and the Android Demo App of Perfectum. | — |
| **Demo Patient** | One of the 10 fictional patients of Perfectum. | "test user" |
| **Reset Demo Patients** | The Demo Control action that brings Demo Patients back to their seed data. The seed date stays. | — |
| **Reseed** | The Demo Control action that moves the seed date of the Perfectum cloud service to today and resets all Demo Patients (`build.py reset`). | — |
| **Local service**, **Cloud service** | The data sources of a Demo App: the Patient API in an environment, or its virtual service. | — |
| **Care Console** | The internal web app for customer care agents. | "portal", "admin UI" |
| **Agent** | A customer care employee who uses the Care Console. Role `AGENT`. | "operator", "rep" |
| **Customer** | A person who owns cars and uses the DriveLink app. Role `CUSTOMER`. | "user" for the person (`userId` is the field name) |
