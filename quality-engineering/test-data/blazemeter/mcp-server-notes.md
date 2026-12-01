# BlazeMeter Test Data: notes for an MCP server

Owner: Quality Engineering.

This page is input for a separate project: an MCP server for BlazeMeter Test Data (models and orchestration) with the same design as the BlazeMeter MCP server (`bzm-mcp`, [github.com/Blazemeter/bzm-mcp](https://github.com/Blazemeter/bzm-mcp)). It gives the design of `bzm-mcp`, maps the Test Data API to that design, and lists the rules that the server must enforce. It does not contain code for the server.

Labels: **[M]** = measured on 2026-11-20 (live API, or the `bzm-mcp` source). **[D]** = from the docs or the Swagger files; not called. **[P]** = a proposal; not built.

## Read in this order

| # | File | What you get |
| --- | --- | --- |
| 1 | [api-reference.md](api-reference.md) | Every endpoint that we used, the envelopes and errors of the three hosts, paging, the workspace lookup, and the model and publish configuration shapes |
| 2 | [README.md](README.md), sections "Agentic setup through the API, step by step" and "Limits and gotchas" | The order of the calls, and the defects and traps |
| 3 | [glossary.md](glossary.md) | The BlazeMeter terms, with the API field of each one |
| 4 | [generator-functions.md](generator-functions.md) and [specs/](specs/) | The 81 generator functions, 71 seed lists, 23 card issuers and 18 example models; the OpenAPI files of TDM and the Asset Repository |
| 5 | [bzm_test_data.py](bzm_test_data.py) | A working client (standard library only). Each command is one tested call sequence. |

Functions in [bzm_test_data.py](bzm_test_data.py) to copy:

| Function | What it does |
| --- | --- |
| `call` | One HTTP call with Basic auth, retry on `429`/`502`/`503`/`504`, and the error body in the exception |
| `build_model` | A complete test data model with an `apiPublish` target and a CSV data source |
| `build_publish_config` | A publish configuration with `create` and `delete` steps, extraction and response actions |
| `upsert_publish_config` | Find or make the package and the asset, then `POST` or `PUT` the asset |
| `masked` | Mask `privateVariables` and secret columns before output |
| `_publish`, `cmd_dry_run` | Stand-alone publish, and the teardown of a dry run (the delete steps sent as create steps) |
| `cmd_check` | Read the master files: publish log, unpublish log, entity CSV |

## The design of `bzm-mcp`

Measured from the source of versions 1.0.1 and 1.3.1 [M].

| Part | How `bzm-mcp` does it |
| --- | --- |
| Layout | `main.py` (key loading, transport, server instructions), `server.py` (`register_tools`), `tools/<domain>_manager.py` (one tool for each domain), `models/` (pydantic), `formatters/` (API object → result object), `config/blazemeter.py` (base URLs, endpoint paths, `TOOLS_PREFIX = "blazemeter"`), `resources/skills/` (1.3.1) |
| Tools | One tool for each domain: `blazemeter_user`, `_account`, `_workspaces`, `_project`, `_tests`, `_execution`, `_help`; 1.3.1 adds `_billing` and `_skills` |
| Tool signature | `async def tests(action: str, args: Dict[str, Any], ctx: Context) -> BaseResult`. The body is `match action:`. An unknown action returns `error = "Action <x> not found in <tool> tool"`. |
| Tool description | Lists each action with its `args`: names, types, defaults, valid ranges. It says when to ask the user first, for example "Do not create a test if the user has not confirmed the location". 1.3.1 adds a `batch` action (`batch_calls: [{action, args}]`) and "Hints". |
| Result | `BaseResult {result: list, total, has_more, error, info, warning}`, dumped with `exclude_none`. `api_request` puts a single object into a list. `has_more = total - (skip + limit) > 0`. |
| HTTP | `httpx.AsyncClient(base_url=BZM_API_BASE_URL, http2=True)`, timeouts: connect 15 s, read 60 s. User-Agent `bzm-mcp/<version> (<os>)`. |
| Errors | `401`/`403` → `"Invalid credentials"`. Other HTTP errors and exceptions → a traceback in `error`, plus a support message. 1.3.1 removes local paths from the traceback. |
| Access check | `tools/bridge.py` reads the parent (project, test) before an action on a child. When the read fails, the action stops. |
| Confirmation (1.3.1) | Decorator `require_confirmation(Operations.X)` asks the user through MCP elicitation. Mode `DELETE` (default: deletes only), `CUD` (create, update and delete) or `NONE`. A client with no elicitation gets an error, not a silent write. |
| Server instructions (1.3.1) | Text in `main.py`: confirm the workspace and project first; ask before every write; never ask the user to upload files in the UI when they are local. |
| Skills (1.3.1) | Markdown in `resources/skills/<name>/SKILL.md` and `references/`, served by `blazemeter_skills` as `blazemeter-skill-<name>://<path>` |
| Key | `BLAZEMETER_API_KEY` = path to the API key JSON (`id`, `secret`). Docker: `API_KEY_ID`, `API_KEY_SECRET`. HTTP Basic. |

The skill `blazemeter-test-data` in `bzm-mcp` 1.3.1 is for the UI only. It says "Test Data entities are managed through the BlazeMeter UI" and has no Test Data endpoint [M]. The pages in this folder fill that gap. They can be a skill of the new server.

## What the Test Data server needs that `bzm-mcp` does not have

1. **Three hosts and three envelopes.** `api_request` knows only v4. The new server needs one request function for each host (v4, TDM, AR), and each must make a `BaseResult`. See [Envelopes, errors and paging](api-reference.md#envelopes-errors-and-paging).
2. **TDM validation errors.** Put `result.details.body[].message` into `error`. A TDM `404` is an HTML page: do not parse it as JSON.
3. **The workspace of a test.** Get it from the test and its project, not from the default project of the user. The default project of our key is in another account. A server that uses it works in the wrong account and finds no Test Data assets [M]. Show the account and workspace names, and let the user confirm them before the first write, as `bzm-mcp` 1.3.1 tells the agent to do.
4. **JSON in a string.** The asset field `data.content` of a publish configuration is a JSON string. Parse it on read and serialize it on write.
5. **Secrets in results.** `GET /tests/{id}` returns `requestConfig.privateVariables` in clear text. The publish log and the entity CSV contain every extracted value, for example pack passwords. Mask these in every result by default.
6. **Writes outside BlazeMeter.** A dry run calls the system under test and makes real records. Treat it as a create, and pair it with its teardown.
7. **Long steps.** With orchestration, a run stays in `CONFIGURING_DEPENDENCIES` for about 15 s before the engines boot [M]. The clean up requests run about 10 s after the run ends [M].

## Proposed tools and actions [P]

The names follow `bzm-mcp`. The run itself (`start`, status, report) stays in `blazemeter_execution` of `bzm-mcp`.

| Tool | Action | Calls | Confirm |
| --- | --- | --- | --- |
| `blazemeter_test_data_models` | `read` | `GET /api/v4/tests/{id}` → `dependencies.data`, masked | — |
| | `set` | `PATCH /api/v4/tests/{id}` `{"dependencies": {"data": <model>}}` | update |
| | `validate` | TDM `POST /workspaces/{ws}/datamodels/validate` | — |
| | `preview` | TDM `POST .../testdata/generate?entityName=` (rows) or `.../generatefile` (`Accept: text/csv`) | — |
| | `check_script` | `GET /api/v4/tests/{id}/files`: warn when the Taurus main file has no `data-sources` entry | — |
| `blazemeter_test_data_orchestration` | `list` | AR `GET /assets?q=type%3Dpublish-configuration&limit=&skip=` | — |
| | `read` | AR `GET /assets/{id}?withData=true`, `content` parsed | — |
| | `upsert` | AR `POST /packages`, then `POST /assets` or `PUT /assets/{id}` | create, update |
| | `delete` | AR `DELETE /assets/{id}`, then `DELETE /packages/{id}` | delete |
| | `dry_run` | TDM `POST /api-publish/publish` with the `create` steps | create |
| | `dry_run_cleanup` | The same call with the `delete` steps sent as `create` steps | delete |
| `blazemeter_test_data_assets` | `list`, `read`, `list_packages`, `export_package` | AR `GET /assets`, `/assets/{id}`, `/packages`, `/packages/{id}/export` [D for export] | — |
| `blazemeter_test_data_catalog` | `list_functions` (filter by group), `list_seedlists`, `list_card_issuers`, `list_examples` | TDM `GET /generator/*`, or the saved copies in [specs/](specs/) | — |
| `blazemeter_test_data_runs` | `check` | `GET /api/v4/masters/{id}/files` → publish log, unpublish log, entity CSV; counts and status codes, masked | — |

Do not expose these endpoints. They delete data permanently or change the service:

| Endpoint | Why |
| --- | --- |
| TDM `DELETE /tests/{id}/data`, `/workspaces/{ws}/data`, `/accounts/{id}/data` | Permanent delete of all Test Data of a test, a workspace or an account |
| TDM `/tdm-connection` writes, `/tdm/clear-cache` | Change the link to the separate Test Data Manager product |
| AR `/config/logger`, `/config/heapdump` | Service administration |

## Rules that the server must enforce

Each rule comes from a measurement. The evidence is in [README.md](README.md#limits-and-gotchas) and [api-reference.md](api-reference.md).

| # | Rule | What the server does |
| --- | --- | --- |
| 1 | A requirement must not be an empty string. | Change `""` to `'""'`, or refuse, before `set` and `validate`. |
| 2 | The CSV column order is the key order of `requirements`. `columnMapping` does not change it. | Keep the order that the caller gives. Say so in the action description. |
| 3 | A Taurus main file with no `data-sources` entry gets no entity CSV on the engine (defect). | `check_script` warns. `set` adds a small extra entity and lists its CSV in `data-sources`, as `bzm_test_data.py` does with `runInfo`. |
| 4 | Do not list the entity CSV in `data-sources` yourself. | BlazeMeter adds it. |
| 5 | An asset `PUT` with `"dependencies": {}` answers `500`. | Leave the field out on `PUT`. |
| 6 | The AR `limit` is 1 to 200. | Clamp it. Page with `skip`. |
| 7 | `runOption: "once"` runs in row 0 only. A JSON pointer or a regular expression cannot use a variable. | Say so in the description. Refuse `${...}` in a `result` path. |
| 8 | Unknown response action names are accepted and do nothing. | Allow only `continueIteration`, `excludeDataRow`, `waitAndRepeat`. |
| 9 | The stand-alone publish runs only `create` steps. There is no unpublish endpoint. | `dry_run_cleanup` sends the `delete` steps as `create` steps. |
| 10 | The asset type is `data-model`. The `type` in a generate or validate body is `datamodel`. | Use constants; a wrong asset type gives 0 results and no error. |
| 11 | `privateVariables` are clear text in the test JSON. | Mask on every read. Never echo them in an error. |
| 12 | `requestConfig.concurency.maxParallel` is spelled so. | Accept `concurrency` from the caller, send `concurency` [D]. |

## A known-good fixture

Test `drivelink-gateway-journey-tdo` (16078836) in account "BlazeMeter SE Demo" (291446), workspace "Ben T" (2194183), project "DriveLink" (2613758) has a complete model with an `apiPublish` target, a CSV data source and a publish configuration asset. See [The DriveLink setup](README.md#the-drivelink-setup). Use it for the read actions. `dry_run` and a run also need the environment `drivelink-vs` and a public URL (the tunnel).

## Not known yet

1. The action names for "Stop Publishing" and "Stop Publishing & Test".
2. Orchestration from a private location (`privateLocation`: `harborId`, `shipId`). Not tested.
3. The stored-model endpoints (`/datamodels/{id}/generate`, `/size`) and the package export and import [D].
4. The API for the UI-only features: data variants editor, "Suggest Data", Data Profiler, Extend CSV, the Publish button. See [README.md](README.md#what-test-data-can-do-and-cannot-do-here).
