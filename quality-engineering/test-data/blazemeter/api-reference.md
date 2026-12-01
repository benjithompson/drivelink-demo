# BlazeMeter Test Data: API reference

Owner: Quality Engineering.

This page lists the Test Data endpoints that we used, and the ones that we only read about. The request and response shapes are cut to the fields that matter. Each section gives the doc URL.

Labels: **[M]** = we called it on the live API on 2026-11-20 and saw this result. **[D]** = from the BlazeMeter docs or the Swagger file; not called.

## Hosts and authentication

| Host | Use | Doc |
| --- | --- | --- |
| `https://a.blazemeter.com/api/v4` | Tests, files, runs (masters), reports | [Test data basics](https://help.blazemeter.com/apidocs/test-data/introduction_basics.htm) |
| `https://tdm.blazemeter.com/api/v1` | Generate, validate, generator functions, API publish | same |
| `https://ar.blazemeter.com/api/v1` | Asset Repository: packages and assets (data models, CSV files, publish configurations) | [Asset repository](https://help.blazemeter.com/apidocs/test-data/asset_repository.htm) |

All three hosts accept the same BlazeMeter API key as HTTP Basic auth (user = key id, password = key secret) [M]. See [Authorization](https://help.blazemeter.com/apidocs/test-data/introduction_authorization.htm).

### Envelopes, errors and paging

The three hosts use three different envelopes. A client must parse each one [M, 2026-11-20].

| Host | Success | Error | Paging |
| --- | --- | --- | --- |
| v4 (`a.blazemeter.com`) | `{"api_version": 4, "error": null, "result": ..., "request_id", "cached"}`; lists add `limit`, `skip`, `total`, `hidden` | `{"api_version": 4, "error": {"code": 400, "message": "Bad Request: ..."}, "result": null, "request_id"}` | `limit`, `skip` |
| TDM (`tdm.blazemeter.com`) | `{"api_version": 1, "result": ..., "request_id"}`. `generate` adds `total` and `billingLimits` at the top level. | `{"api_version": 1, "error": "Validation failed", "result": {"status": 400, "message", "details": {"body": [<JSON Schema errors>]}}}`. An unknown path answers `404` with an HTML page, not JSON. | none |
| AR (`ar.blazemeter.com`) | `{"limit", "skip", "total", "timestamp", "request_id", "result": [...]}`; one object: `result` is the object | `{"timestamp", "request_id": "", "error": "Asset <id> not found."}` (a string) | `limit` (1 to 200; `201` answers `400 "Limit must be less than or equal to 200"`), `skip`. `offset` is ignored. |

Other facts that the specs do not show [M]:

| Fact | Detail |
| --- | --- |
| Find the workspace of a test | `GET /api/v4/tests/{id}` → `projectId`; `GET /api/v4/projects/{projectId}` → `workspaceId`. Do not use `GET /api/v4/user` → `defaultProject.workspaceId`: for this key, the default project is in another account and workspace (0 Test Data assets). All DriveLink items are in account "BlazeMeter SE Demo" (291446), workspace "Ben T" (2194183). |
| Asset types in the workspace | `data-model`, `data-model-file`, `global-entity`, `mock-svc`, `publish-configuration`, `test`. Filter with `q=type%3D<type>`. The type is `data-model`, not `datamodel` (`q=type%3Ddatamodel` gives 0 results and no error). |
| Asset fields in a list | `id`, `name`, `displayName`, `type`, `packageId`, `workspaceId`, `accountId`, `metadata`, `isSystem`, `isEnterprise`, `isDigital`, `isAccShared`, `dataAccessible`, `createdAt`, `createdBy`, `createdByEmail`, `updatedAt`, `updatedBy`, `updatedByEmail`. No `data`: add `?withData=true` to a single `GET`. |
| Package fields | `id`, `name`, `displayName`, `version`, `workspaceId`, `accountId`, `createdAt`, `createdBy`, `createdByEmail`, `updatedAt`, `updatedBy`, `updatedByEmail` |
| Generator catalog | `GET /api/v1/generator/functions` items: `group`, `function` (signature), `name`, `returns`, `description`, `example`, `parameters[{name, description, type}]`. Groups: `ai`, `condition`, `csv`, `datetime`, `logical`, `numeric`, `special`, `text`. Saved in [specs/](specs/) and as a table in [generator-functions.md](generator-functions.md). |
| Model type in a body | `"type": "datamodel"` in the `data` object of `validate` and `generate`. This is not the asset type. |

Saved copies of the specs and catalogs: [specs/README.md](specs/README.md).

Machine-readable specs (not linked from the docs) [M]:

| Spec | URL |
| --- | --- |
| TDM ("Data Designer API", OpenAPI 3.0.3) | `https://tdm.blazemeter.com/docs/` (needs Basic auth). The spec is inside `swagger-ui-init.js` as `swaggerDoc`. |
| Asset Repository | `https://ar.blazemeter.com/api-doc/v3/swagger.json` (no auth) |

Doc errors that we found:

- Some doc samples contain invisible characters in the path (`/​api​/v1​/workspaces​/`). Type the path again; do not copy it.
- The asset repository page shows `https://ar.blazemeter.com/api-doc/v3/...` as an API path. The real path is `https://ar.blazemeter.com/api/v1/...` [M].
- The update page shows no method. The Swagger file says `PUT /api/v1/workspaces/{wsId}/assets/{aId}` [M].
- The doc samples give `requirements` with no order rule. The order is the CSV column order [M].

## 1. The model inside a test (v4 test API)

Doc: [Test data usage scenarios](https://help.blazemeter.com/apidocs/test-data/usage_scenarios.htm), [The Test Data object](https://help.blazemeter.com/apidocs/test-data/the_test_data_object.htm).

A test keeps its model in `dependencies.data`. A test with no model has `"dependencies": []` [M].

```http
GET  /api/v4/tests/{testId}                       -> result.dependencies
PATCH /api/v4/tests/{testId}  {"dependencies": {"data": <model>}}     [M]
```

The docs say "PUT the updated test". `PATCH` with only `dependencies` works and keeps the other fields [M].

Model shape (trimmed from our test 16078836) [M]:

```json
{
  "schema": "http://blazemeter.com/blazedata/schema",
  "id": "datamodels/testParameters", "title": "Test Parameters", "kind": "tdm", "type": "object",
  "entities": {
    "packCustomers": {
      "title": "packCustomers", "type": "object", "repeat": 2,
      "properties":   {"email": {"type": "string"}, "rowNo": {"type": "integer"}, "template": {"type": "string"}},
      "requirements": {"email": "\"\"", "rowNo": "sequenceGenerator(1)",
                       "template": "valueOfCSV(\"pack-settings.csv\", \"template\")"},
      "datasources": [{"id": {"fileName": "pack-settings.csv"}, "type": "csv", "name": "pack-settings.csv", "loop": true}],
      "targets": {
        "defaultCsv": {"type": "csv", "file": "packCustomers.csv", "isHeadless": false},
        "drivelinkDataPacks": {
          "type": "apiPublish",
          "requestConfig": {"baseUrl": "https://<gateway>", "privateVariables": {"testDataKey": "<secret>"}},
          "privateLocation": [],
          "publishConfigurationName": "<packageId>/<publish-configuration asset name>"
        }
      }
    }
  }
}
```

Rules that we found:

| Rule | Evidence |
| --- | --- |
| A requirement must not be the empty string. Use `"\"\""` for a value that the orchestration fills. | `validate` → `"Parameter value is required."` [M] |
| A parameter with no requirement is not in the CSV. | `generatefile` [M] |
| The CSV column order is the key order of `requirements`. `targets.defaultCsv.columnMapping` does not change it in `generatefile`. | `generatefile` [M] |
| A `valueOfCSV` data source reads a file that is uploaded to the test (`POST /tests/{id}/files`). | Existing UI tests in the workspace [M] |
| A shared entity is referenced with `extends: [{"model": "<assetId>/datamodel/<assetId>", "entityMapping": {"E": "E"}}]`. | Test 15342076 in the workspace [M] |
| The UI stores variants as `dataSets` on the shared model and `dataSet: "datasets/<id>"` on the test entity. | Model `DbankDemo` [M] |
| `privateVariables` are in clear text in `GET /tests/{id}`. | [M] |
| A virtual service is attached with an entity target `{"type": "mock", "serviceId": "MS-<service>-<id>", "serviceName": "<name>"}`, keyed by the id of the service data model asset. | Test 14762476 in the workspace [M] |

## 2. Generate and validate (TDM)

Docs: [Generate test data](https://help.blazemeter.com/apidocs/test-data/generate.htm), [Validate](https://help.blazemeter.com/apidocs/test-data/validate.htm), [Structures](https://help.blazemeter.com/apidocs/test-data/appendix_structures.htm).

```http
POST /api/v1/workspaces/{ws}/datamodels/validate                       body: {"data":{"type":"datamodel","attributes":{"model":<model>,"context":{"csvs":[]}}}}   [M]
POST /api/v1/workspaces/{ws}/testdata/generate?entityName=<entity>     same body -> {"total":2,"result":[{row},...],"billingLimits":{...}}   [M]
POST /api/v1/workspaces/{ws}/testdata/generatefile   Accept: text/csv  same body -> the CSV of all entities   [M]
POST /api/v1/workspaces/{ws}/datamodels/{assetId}/generate | /generatefile | /validate   (stored model, optional override)   [D]
GET  /api/v1/generator/functions | /seedlists | /cardIssuers | /examples   [D]
```

- `validate` answers `200` with `{"isValid": true}` or `{"isValid": false, "report": {...}, "invalidEntity": "..."}` [M].
- `generate` with a model error answers `400` and the report [M].
- A `valueOfCSV` file needs `context.csvs: [{"name": "pack-settings.csv", "location": "<URL>"}]`. The signed `link` of `GET /api/v4/tests/{id}/files` works as the location [M].
- `billingLimits.total` is 10,000 rows for this account (plan "Perforce Internal SE") [M].
- The generator gives a UUID-like value for `uuidGenerator()`, for example `2f0033c9-83cf-bd57-05f0-35c5eee25f4d` [M].

## 3. Orchestration: the publish configuration asset (Asset Repository)

Docs: [Orchestration](https://help.blazemeter.com/apidocs/test-data/orchestration.htm), [Structures: API publish config](https://help.blazemeter.com/apidocs/test-data/appendix_structures.htm), user guide [Test Data Orchestration](https://help.blazemeter.com/docs/guide/test-data-orchestration.html).

The UI makes one package and one asset of type `publish-configuration` for each target. The target points to it with `"<packageId>/<assetName>"` [M]. We do the same.

```http
POST /api/v1/workspaces/{ws}/packages   {"name": "drivelink-packs-test-16078836", "displayName": "...", "version": "1.0.0", "dependencies": {}}   -> result.id   [M]
POST /api/v1/workspaces/{ws}/assets     {"packageId": "<id>", "name": "<same name>", "displayName": "...", "type": "publish-configuration",
                                         "metadata": {}, "data": {"content": "<publish config as a JSON string>"}, "dependencies": {}}   [M]
PUT  /api/v1/workspaces/{ws}/assets/{assetId}   same body   [M]
GET  /api/v1/workspaces/{ws}/assets/{assetId}?withData=true   -> result.data.content   [M]
GET  /api/v1/workspaces/{ws}/assets?q=type%3Dpublish-configuration&limit=200   (limit max 200)   [M]
DELETE /api/v1/workspaces/{ws}/assets/{assetId} ; DELETE /api/v1/workspaces/{ws}/packages/{pId}   [D, used by `remove`]
```

Publish configuration (the `content`), trimmed [M]:

```json
{
  "packCustomers": {
    "create": [{
      "method": "POST", "runOption": "each",
      "url": "${_env.baseUrl}/qe/test-data/v1/packs?wait=true",
      "headers": {"Content-Type": "application/json", "X-Test-Data-Key": "${_env.testDataKey}"},
      "request": "{\"template\":\"${_data.template}\",\"customers\":1,\"vehiclesPerCustomer\":${_data.vehiclesPerCustomer},\"ttlMinutes\":${_data.ttlMinutes},\"label\":\"${_data.packLabel}\"}",
      "result": {"packId": {"source": "body", "value": "/packId", "type": "jsonpointer"},
                 "email":  {"source": "body", "value": "/customers/0/email", "type": "jsonpointer"}}
    }],
    "delete": [{
      "method": "DELETE", "runOption": "each",
      "url": "${_env.baseUrl}/qe/test-data/v1/packs/${_data.packId}",
      "headers": {"X-Test-Data-Key": "${_env.testDataKey}"},
      "assertions": [{"condition": {"selector": {"statusCode": {}}, "test": {"within": {"s": 400, "e": 499}}},
                      "actions": [{"continueIteration": {}}]}],
      "catch": {"actions": [{"continueIteration": {}}]}
    }]
  }
}
```

Step fields (Swagger `ApiPublishCtx`) [D, the ones marked M we used]:

| Field | Values |
| --- | --- |
| `method` | `GET`, `POST`, `PUT`, `DELETE`, `PATCH` [M] |
| `runOption` | `each` (one request per row) or `once` (row 0 only) [M]. Required by the Swagger file. |
| `url`, `headers`, `request` | Template strings: `${_data.p}`, `${_data.Entity.p}`, `${_data.Entity.ALL}`, `${_env.p}`, `${_var.p}`, `${_fn.json(...)}`, `${_fn.each(...)}`, Lodash `${_fn._.toUpper(...)}` [M for `_data`, `_env`, `_var`] |
| `result` | `{name: "/json/pointer"}` [M] or `{name: {"source": "body"\|"header", "value": "...", "type": "jsonpointer"\|"regex"\|"xpath"}}` [M for jsonpointer and regex]. A name in `properties` goes into the row; another name becomes `${_var.name}` [M]. |
| `assertions` | `[{condition: {selector: {statusCode: {}}, test: {within: {s, e}}}, actions: [...]}]` [M] |
| `catch` | `{actions: [...]}`: the fallback for a network error [D] |

Action names that have an effect [M]: `continueIteration` (UI "Stop Iteration"), `excludeDataRow` (UI "Exclude Data Row for Test"), `waitAndRepeat` (repeats the request; see `requestConfig.repeatCount`, `repeatWait`). We did not find the names for "Stop Publishing" and "Stop Publishing & Test". Unknown names are accepted and do nothing [M].

`requestConfig` keys (Swagger) [D]: `baseUrl`, `withCredentials`, `auth {username, password}`, `xsrfCookieName`, `xsrfHeaderName`, `proxy {protocol, host, port, auth}`, `concurency {maxParallel}` (spelled so), `privateVariables {name: value}`, `repeatCount`, `repeatWait`. Other keys are also usable as `${_env.<key>}` [M].

## 4. Stand-alone publish (dry run, no test)

Doc: [Orchestration: Publish Data Model](https://help.blazemeter.com/apidocs/test-data/orchestration.htm).

```http
POST https://tdm.blazemeter.com/api/v1/api-publish/publish
{"data": {"type": "api-publish", "attributes": {
   "data": [{"packLabel": "bzm-tdo 1", "template": "fleet", ...}],      // the rows
   "publishConfig": {"packCustomers": {"create": [<steps>]}},
   "publishKey": "packCustomers",
   "requestConfig": {"baseUrl": "https://<gateway>", "privateVariables": {"testDataKey": "<secret>"}},
   "properties": ["email", "password", ...],                             // the row fields
   "privateLocation": {}}}}
-> 200 {"result": {"responses": [{"steps": [{"httpRequest", "httpResponse", "extractedResponse"}], "updatedModel": {row}}], "log": "<text>"}}   [M]
```

| Fact | Evidence |
| --- | --- |
| The calls come from the BlazeMeter cloud, US East (Cloudflare `cf-ray` suffix `IAD`). | [M] |
| Only the `create` steps run. To test the `delete` steps, send them as `create` steps. There is no `unpublish` endpoint (`404`). | [M] |
| `updatedModel` is the row after extraction. | [M] |
| A `once` step runs in row 0. Its extracted values and `_var` values are not visible in later rows. | [M] |
| A JSON pointer or a regular expression in `result` is not a template: `/${_data.k}` stays literal. | [M] |
| When an extraction fails and the step has no `catch`/`assertions`, the log says "Skipping data row 0 / Will not test any data rows after row 0 / Marking test as failed". | [M] |
| Private variables show as `##PRIVATE_VARIABLE:<name>##` in the request headers of the answer and the log. | [M] |
| A missing variable becomes an empty string. The answer then lists `resolveErrors` in the request headers. | [M] |
| One row with `wait=true` took 1.2 s for the whole publish call. `dry-run --rows 2` (generate, publish, delete) took 6 s. | [M] |

## 5. Test files, runs and logs (v4)

Docs: BlazeMeter Performance API (see the skill `blazemeter-perfecto-apis`).

```http
POST /api/v4/tests                       {"name", "projectId", "configuration": {"type": "taurus", "scriptType": "taurus", "filename": "blazemeter-gateway.yaml", ...}}   [M]
POST /api/v4/tests/{id}/files            multipart field "file"   [M]
GET  /api/v4/tests/{id}/files            -> [{name, link (signed URL)}]   [M]
PATCH /api/v4/tests/{id}                 {"overrideExecutions": [{"concurrency": 2, "holdFor": "60s", "rampUp": "10s", "locations": {"us-east4-a": 2}, ...}]}   [M]
POST /api/v4/tests/{id}/start            -> result.id = masterId   [M]
GET  /api/v4/masters/{id}/status         -> status ... ENDED   [M]
GET  /api/v4/masters/{id}/sessions ; GET /api/v4/sessions/{sid}/reports/logs   -> log files with dataUrl   [M]
GET  /api/v4/masters/{id}/reports/aggregatereport/data   -> per label: samples, errorsCount, 95line   [M]
GET  /api/v4/masters/{id}/files          -> result.master.data[] (copy of the test files = what the engine reads)
                                            result.master.files.tests[].files[] (what Test Data wrote)   [M]
GET  /api/v4/taurus/{sessionId}/original-config   -> the Taurus file that the engine runs   [M]
```

What Test Data writes for a run into `files.tests[]` [M]: `blazedata-api-publish.log`, `blazedata-api-unpublish.log`, `<entity>.csv` for each entity, and the main Taurus file with two changes: `data-sources` entries for the entity CSV files, and `settings.master_publish_url` (a signed TDM URL `.../api/v1/master/{masterId}/test/{testId}/publish`).

The engine uses these files only when the Taurus file already has a `data-sources` entry (`hasDataSources: true` in the engine config). Without one, the engine runs the original file and has no entity CSV [M, masters 84022589 and 84022782].

## 6. Endpoints we read about and did not use

| Endpoint | Purpose | Doc |
| --- | --- | --- |
| `GET /api/v1/workspaces/{ws}/datamodels/{id}` (TDM) | Old read of a stored model. Deprecated; use the Asset Repository. | [Get a Data Model](https://help.blazemeter.com/apidocs/test-data/get.htm) |
| `POST /api/v1/workspaces/{ws}/datamodels/{id}/size` | The row count of a stored model with an override. | Swagger |
| `GET/POST /api/v1/workspaces/{ws}/tdm-connection`, `/tdm/models`, `/tdm/environments`, `/tdm/filter-av` | Link to the Test Data Manager product (Find & Reserve). | Swagger |
| `GET /api/v1/workspaces/{ws}/trackings`, `/commands/{id}` | Progress of long tasks. | Swagger |
| `DELETE /api/v1/tests/{test_id}/data` | Permanently delete the BlazeData data of a test. | Swagger |
| `DELETE /api/v1/workspaces/{ws}/data`, `/accounts/{id}/data` | The same for a workspace or an account. Dangerous. | Swagger |
| AR `/assets/{id}/dependencies`, `/packages/{id}/export`, `/packages/import` | Links between assets; export and import of packages (backup). | AR Swagger |
| SV `virtual_services_test_data` (PAG MCP, server `blazemeter-sv-fork`) | Service data of virtual services: `create_from_schema`, `create_from_csv`, `read`, `update`, global variables. | MCP tool description |
