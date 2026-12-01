# BlazeMeter Test Data: glossary

Owner: Quality Engineering.

This page explains the BlazeMeter Test Data terms in our words. It also shows how each term maps to the DriveLink terms of [GLOSSARY.md](../../../GLOSSARY.md). Use the DriveLink term when you write about our own tools. Use the BlazeMeter term only for the BlazeMeter object.

The first table has every term of the official glossary page, [Test Data glossary](https://help.blazemeter.com/apidocs/test-data/appendix_glossary.htm). The second table has the other terms that the API and the user guide use.

Labels: **[M]** = we measured it on the live API. **[D]** = the BlazeMeter docs say it; we did not check it.

## Terms of the official glossary

| BlazeMeter term | Meaning, in our words | API field | DriveLink term |
| --- | --- | --- | --- |
| Account ID | The number of the BlazeMeter account. Ours is 291446 ("BlazeMeter SE Demo"). | `accountId` | — |
| Asset Dependencies | A link from one asset to another asset, for example from a virtual service to a data entity. | `dependencies` (asset), `/assets/{id}/dependencies` | — |
| Asset Package | A group of assets in one workspace, with a version. The UI makes one package for each orchestration. | `packageId`, `/packages` | — |
| Asset Repository | The store of shared assets of one workspace (data models, CSV files, publish configurations, virtual service data). Host `ar.blazemeter.com`. | `/api/v1/workspaces/{wsId}/assets` | — |
| Data Model ID | The id (a UUID) of a data model that is stored as an asset. | `id` of an asset with `type: data-model` | — |
| Project ID | The number of a BlazeMeter project. "DriveLink" is 2613758. | `projectId` | — |
| Test Data Model | A JSON document that says which test data to make. It has one or more entities. A test keeps its own model in `dependencies.data` [M]. A shared model is an asset. | `kind: "tdm"` (tests), `kind: "sdm"` (virtual services) | Template (the shape) |
| Test Data Entity | A named set of data parameters that a test uses together, one row per use. BlazeMeter writes each entity to a CSV file, `<entity>.csv` [M]. | `entities.<name>` | Manifest customer (one row = one customer and one car) |
| Test Data Requirements | One expression per parameter that makes its value, for example `randInt(1, 9)` or `$name + '@x.test'`. The order of the requirements is the column order of the CSV [M]. An empty string is not allowed; use `'""'` [M]. | `requirements.<param>` | — |
| Test Data Model Inheritance | A model can extend a shared model and change some of its values for one test. | `extends: [{model, entityMapping}]` | — |
| Entity Data Source | A place that a requirement reads from, for example a CSV file that is uploaded to the test. | `datasources: [{type: "csv", name, loop}]`, read with `valueOfCSV("file.csv", "column")` | — |
| Entity Data Target | A thing that BlazeMeter does with the rows: write a CSV file, or send HTTP requests to the system under test (orchestration). | `targets.<name>` with `type: "csv"` or `type: "apiPublish"` | — |
| Test Data Model Publish | The step before a run in which BlazeMeter makes the rows and runs the targets. The same idea runs the delete requests after the run ("unpublish"). | `/api-publish/publish`, logs `blazedata-api-publish.log`, `blazedata-api-unpublish.log` | Create a data pack (publish), teardown (unpublish) |
| Workspace ID | The number of a BlazeMeter workspace. "Ben T" is 2194183. Assets and models never cross a workspace. | `workspaceId`, `{workspace_id}` in paths | — |
| Master ID | The id of one run of a test. It is also the report id. | `masterId` | — |

## Other terms

| BlazeMeter term | Meaning, in our words | API field | DriveLink term |
| --- | --- | --- | --- |
| Data Parameter | One value of an entity row, used in a script as `${name}`. Names: letters, digits and `_`; not a digit first. | `properties.<param>` | Manifest field (`email`, `vin`, ...) |
| Data Variant | Another set of values for the same entity. A test selects one variant. | `dataSets: [{id, title, requirements}]`, `dataSet` on the test entity | — |
| Data generator function | A built-in function for a requirement: text, numbers, dates, lists, seed lists, credit cards, UUIDs. | `GET /api/v1/generator/functions` | — |
| Seed list | A built-in list of sample values (names, streets, banks, ...), used with `randlov(0, seedlist("name"))` or `valueFromSeedlist(...)`. | `GET /api/v1/generator/seedlists` | — |
| Card issuer | A credit card issuer for `randCreditCard(issuer)`. | `GET /api/v1/generator/cardIssuers` | — |
| Repeat (rows) | The number of rows that BlazeMeter makes for an entity. | `repeat` | `customers` of a `fleet` pack |
| Test Data Orchestration | The feature that calls the APIs of the system under test before and after a run, so that the data exists there. | an `apiPublish` target plus a publish configuration | Data pack life cycle |
| Data Target (UI) | The UI name of one orchestration: settings, API requests, clean up requests. | `targets.<name>` with `type: "apiPublish"` | — |
| API Request | A request that runs before the run (create, read, update or delete data). | `create: [...]` steps | `POST /packs` |
| Clean Up Request | A request that runs after the run. | `delete: [...]` steps | `DELETE /packs/{packId}` (teardown) |
| Publish configuration | The asset that holds the API requests and clean up requests of one target, keyed by entity name. | asset `type: publish-configuration`; referenced as `publishConfigurationName: "<packageId>/<assetName>"` [M] | — |
| Publish key | The entity name that selects the part of the publish configuration to run. | `publishKey` | — |
| Run option | `each`: one request for each row (default). `once`: one request only, in row 0 [M]. | `runOption` | — |
| Configuration properties | Settings of a target: `baseUrl`, credentials, proxy. Used as `${_env.baseUrl}`. | `requestConfig` | Gateway URL |
| Private properties | Secret values of a target, used as `${_env.<name>}`. The logs show `##PRIVATE_VARIABLE:<name>##` [M]. The test JSON keeps the value in clear [M]. | `requestConfig.privateVariables` | `X-Test-Data-Key` |
| Extract from response | Copy a value from a response (JSON pointer, regular expression or XPath) into a data parameter or a local variable. | `result: {name: {source, value, type}}`, or `result: {name: "/pointer"}` [M] | Read the manifest |
| Local variable | A value that only the next requests of the same row can use. | `${_var.<name>}` | — |
| Response action | What to do when a response matches a condition: stop iteration, exclude the row, wait and repeat, and others. | `assertions: [{condition, actions}]`, `catch` | — |
| Publish Execution Location | Where the orchestration requests run: the BlazeMeter cloud (default) or a private location with "Data Orchestration" on. | `privateLocation` (`harborId`, `shipId`) | — |
| Model override | A change to a stored model for one generate call: other entities, other row counts, other CSV files. | `model`, `iterationOverride`, `context` | — |
| Billing limits | The row limit of the account plan for one generate call. Ours: 10,000 rows [M]. | `billingLimits` | — |
| Test Data Manager (TDM) connection | A link to the separate Broadcom/Perforce Test Data Manager product ("Find & Reserve"). Not used here. | `/tdm-connection`, `/tdm/models` | — |
| Service data | The test data model of a virtual service. | `kind: "sdm"`, asset `MS-<service>-<id>` | Virtual service dataset (see [../../virtual-services/upstreams/README.md](../../virtual-services/upstreams/README.md)) |

## Map: DriveLink terms to BlazeMeter terms

| DriveLink term | BlazeMeter term | Note |
| --- | --- | --- |
| Data pack | The rows of an entity after the publish | Our pack holds the real records in the services. A BlazeMeter row only holds the ids. |
| Template (`fleet`, `ev-owner`, ...) | Test data model (the shape) | Our template is in `test-data-service`. The BlazeMeter model only says which fields a row has. |
| Manifest | The extracted values of the entity rows | The orchestration copies the manifest fields into the row with JSON pointers. |
| Teardown | Clean up requests (unpublish) | They run after the run, also when the run fails [M: master 84022589]. |
| Consistency check | — | BlazeMeter has no such step. `?wait=true` makes our service do it before it answers. |
| Baseline pack | A static CSV data source | Not used in the orchestration. |
