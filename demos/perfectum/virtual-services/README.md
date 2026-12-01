# Perfectum: the virtual service perfectum-patient-api

Owner: Perfectum demo. Paths on this page are relative to this folder.

## Short answer

The BlazeMeter virtual service `perfectum-patient-api` serves the Perfectum Patient API on the same paths as the
gateway (`/perfectum/api/v1/...`). It keeps the state of each Demo Patient: refill requests, booked and canceled
appointments, new messages and read messages. [build.py](build.py) makes it from the seed of perfectum-api
([../services/app/seed.py](../services/app/seed.py)). The conformance suite passes 23 of 23 on the virtual service
and on perfectum-api (measured on 2026-11-30, see [Results](#results)).

## What exists

Account "BlazeMeter SE Demo" (291446), workspace "Ben T" (2194183). Location: BlazeMeter cloud, US East, 1 replica,
HTTPS endpoint. A request that matches no transaction gets `404` `No match Found`.

| Resource | Id or name |
| --- | --- |
| Service | `perfectum-patient-api`, 449309 |
| Virtual service | `perfectum-patient-api`, 376694, `RUNNING` |
| Data model | `MS-perfectum-patient-api-449309`: the entities `medications`, `appointments`, `messages` |
| Global variables | `global-entity-449309`: `seededOn`, `labDateA`, `labDateB` |
| Transactions | 138, with 130 state actions (`STATE_UPDATE`) |
| Key in `secrets.properties` | `PERFECTUM_API_VS_URL` (the endpoint, without `/perfectum/api/v1`) |

`build.py` makes all of these resources with the BlazeMeter REST API. No resource comes from the SV MCP. No file in
the repository has the endpoint or the key.

| File | Content |
| --- | --- |
| [build.py](build.py) | `data`, `plan`, `apply`, `reset`, `status`, `stop`, `test`. Standard library only. |
| [transactions.json](transactions.json) | The planned transactions and state actions (written by `build.py plan`). It has the fixed session tokens of the virtual service. They are not secrets. |
| [data/](data/) | The seed data for one seed date: `medications.csv`, `appointments.csv`, `messages.csv`, `globals.json` (written by `build.py data`). |
| [conformance/](conformance/) | The consumer contract of the Patient API. It runs against any implementation. |

## Commands

The key file is `api-key.json` in the repository root, or the path in `BLAZEMETER_API_KEY`. The script never prints
the key or the endpoint.

```sh
./build.py data          # write data/ for today; no BlazeMeter call
./build.py plan          # write transactions.json; no BlazeMeter call
./build.py apply         # make or update, deploy, write PERFECTUM_API_VS_URL
./build.py reset         # seed data for today, and reset the state of all 10 Demo Patients
./build.py status
./build.py stop          # stop the virtual service when no environment uses it
uv run --with pytest python build.py test -q    # the conformance suite against the virtual service
```

`apply` compares each transaction and its actions with the plan. It changes only what is different. A change of the
seed data resets the state. A change of the transactions only keeps the state.

The real side: start perfectum-api in memory and run the same suite.

```sh
cd ../services && PORT=18999 python -m app &
cd ../virtual-services && PERFECTUM_API_URL=http://localhost:18999/perfectum/api/v1 python -m pytest -q -p no:cacheprovider conformance
```

## The data entities

`build.py data` writes one row for each seed object of each Demo Patient, from `seed.record()`. Each field name is
unique across the entities. Each row has a key `<patient id>/<object id>`.

| Entity | Rows at the seed | Key field | Other fields |
| --- | --- | --- | --- |
| `medications` | 40 (4 for each patient) | `medKey` | `medPid`, `medId`, the fields of `Medication`, with `medRefillRequestedOn` and `medRefillPharmacyId` empty |
| `appointments` | 30 (3 for each patient) | `apKey` | `apPid`, `apKind` (`seed` or `new`), `apId`, the fields of `Appointment` |
| `messages` | 20 (2 for each patient) | `msKey` | `msPid`, `msKind` (`seed` or `new`), `msId`, the fields of `Message` |

The lab results do not change, so they are fixed text in the record transaction. Their two dates are the global
variables `labDateA` and `labDateB`. `seededOn` is the seed date.

## The transactions

The lowest priority number wins. "Token" is the fixed session token of the patient in the path:
`vs-<patient id>-<16 hex characters>`.

| Priority | Transaction | Count | Request | Answer and state change |
| --- | --- | --- | --- | --- |
| 1 | health | 1 | `GET /health` | `{"status": "UP", ...}` |
| 2 | sign in | 10 | `POST /session`, the username (case and spaces ignored) and `Demo2026!` | `{challengeId: "chl-pNN", maskedPhone}` |
| 2 | verify | 10 | `POST /session/verify`, `chl-pNN` and `123456` | `{token, patientId, firstName, lastName}` |
| 4–5 | sign-in errors | 3 | the other bodies | `401` `INVALID_CREDENTIALS`, `INVALID_CODE` (a known challenge) or `INVALID_CHALLENGE` |
| 2 | record | 10 | `GET /patients/pNN/record`, token | The record. It reads the rows of the patient with `blazeData ... 'where medPid = "pNN"'` (and the same for the other entities). |
| 1 | refill, not refillable | 10 | `POST .../medications/albuterol/refill`, token | `409` `NOT_REFILLABLE` |
| 2 | refill | 10 | `POST .../medications/${medId}/refill`, token | `201`. Sets `refillRequestedOn` (today) and `refillPharmacyId`. Stores the message `msg-<requestId>` "Refill request received", with the medication name. |
| 2 | book | 10 | `POST .../appointments`, token | `201` and the appointment. Stores the row (30 minutes, `Scheduled`, `cancelComments` empty) and the message `msg-<id>` "Appointment Scheduled". |
| 2 | cancel | 10 | `POST .../appointments/${apId}/cancel`, token | `{id, status: "Canceled"}`. Sets `Canceled` and the comments. Stores the message `msg-<requestId>` "Appointment Canceled", with the visit type, date and time of the row. |
| 2 | read message | 10 | `POST .../messages/${msId}/read`, token | `{id, read: true}`. Sets `read`. |
| 2 | reset | 10 | `POST .../reset`, token | `{status: "RESET", patientId}`. Six actions put the rows of the patient back to the seed (see [Reset](#reset)). |
| 3 | unknown id | 30 | refill, cancel or read with an id that no row has | `404` `MEDICATION_NOT_FOUND`, `APPOINTMENT_NOT_FOUND` or `MESSAGE_NOT_FOUND` |
| 4 | other path | 10 | any other path under `/patients/pNN/`, token | `404` `NOT_FOUND` |
| 5 | unknown patient | 1 | a patient id that is not `p01`–`p10` | `404` `PATIENT_NOT_FOUND` |
| 6 | other patient | 1 | the token of another patient | `403` `FORBIDDEN` |
| 7 | no token | 1 | no `Authorization` header | `401` `UNAUTHORIZED` "Sign in first" |
| 8 | bad token | 1 | any other `Authorization` header | `401` `UNAUTHORIZED` "The session expired. Sign in again." |

All errors are problem bodies (`application/problem+json`) with `type`, `title`, `status`, `code`, `detail` and
`correlationId`, as on perfectum-api. The answers send `X-Correlation-Id` back.

## How the state is keyed

- Each patient has its own transactions. The patient id and the token are fixed text in them. So a request for
  patient p10 reads and changes only the rows with `p10`.
- A URL variable, for example `${apId}` in `.../appointments/${apId}/cancel`, selects the row that has this value.
  The answer and the message read the fields of that row (`${apVisitType}`). A row that a state action stored at run
  time is also selected (measured).
- Each state action selects its rows with the key, for example `apKey EQUALS "p10/${apId}"`. So an update changes
  only the row of the patient in the path.
- New rows have the kind `new`. Seed rows have the kind `seed`.

## Reset

| Reset | Scope | How | Time (measured) |
| --- | --- | --- | --- |
| One patient | The record of one Demo Patient | `POST /perfectum/api/v1/patients/pNN/reset` with the token of the patient. The test suite does this. | Under 1 s |
| Full | All 10 Demo Patients, and the seed dates | `./build.py reset` | 26 s with the same seed date; 37–42 s with a new seed date |

The reset of one patient runs six state actions:

1. Medications of the patient: `refillRequestedOn` and `refillPharmacyId` become empty.
2. Appointments of the patient with the kind `new`: deleted.
3. `pNN-appt-1`: `Scheduled`, `cancelComments` empty.
4. `pNN-appt-2` and `pNN-appt-3`: `Completed`, `cancelComments` empty.
5. Messages of the patient with the kind `new`: deleted.
6. Messages of the patient: `read` is `true`.

The full reset writes the seed data for today, uploads the files that changed, and configures the virtual service
with `keepBlazeData=false`. The seed dates are relative to the seed date, as on perfectum-api. They move to today
only with the full reset (or `apply` on a new day). Before a demo on a new day, select **Reseed** in Demo Control
(Perfectum → Run tests, or Virtual services). The command behind it is `./build.py reset`.

## Differences from the real side

| Topic | perfectum-api | Virtual service |
| --- | --- | --- |
| Session token | A JWT that expires after 12 hours | A fixed token for each patient. It does not expire. A token of one side does not work on the other side. |
| Seed date | The reset of one patient makes today the seed date of that patient | The seed date is the same for all patients: the day of the last `build.py reset` or `apply` with new data. The reset of one patient does not change the dates. |
| "Today" | The date of the service host | The UTC date of the virtual service (`now` helper) |
| The same request again | The same `requestId` or appointment `id` gives one message and one appointment | Each request adds a row. Two requests with the same id give two messages or two appointments. |
| Validation | `400` `VALIDATION_FAILED` for a missing or wrong field (date and time format, lengths) | No validation. A missing field is stored as an empty value. |
| An id of another patient | `404` | Refill, cancel and read find a row by its id in all patients. If only another patient has this id, the answer is `200`, the rows do not change, and a cancel adds a message with the data of that other appointment. Seed ids contain the patient id, so only ids that clients make can meet this case. |
| A wrong method | `405` `METHOD_NOT_ALLOWED` | `404` `NOT_FOUND` |
| Correlation id when the request has none | The same `pf-<uuid>` in the header and the body | Two different `pf-<uuid>` values in the header and the body |
| Order of the lists | A new message comes first | A new row comes last. Clients sort the lists. |
| `/healthz` | Served | Not served. `/perfectum/api/v1/health` is served. |

## Template rules (measured on 2026-11-30)

These rules come from probes on a throwaway virtual service. The probe resources are deleted.

- `${#each (blazeData 'medications' 'where medPid = "p10"')}` selects rows. `@last` works in the loop.
- SV turns `${` into `{{`. A `{` before `${`, or a `}` after the closing `}`, makes a triple brace. The transaction
  then never matches, with no error. `build.py` refuses such a template. Keep a space: `{ "id": ${toJson apId} }`.
- `${toJson field}` writes a JSON string with escapes. Use it for each text field.
- The CSV import turns the two characters `\n` into a new line. `build.py data` writes new lines as `\n`.
- A text in a state action keeps a new line when the definition has a real new line character.
- `jsonPath` of a JSON boolean is not equal to `'true'` in `#eq`. The record stores the raw value and compares the
  stored text.
- An action can read the state (`blazeData`) and the fields of the row that the URL variable selected.
- `UPDATE_OBJECT` can set an empty value. Two filters are combined with AND. `IN_LIST` works.
- `${sql ...}` gives nothing in the `NO_SQL` mode. This service does not use it.
- The API lists the actions of a transaction in no fixed order. The actions of one transaction here do not depend
  on each other.
- `configure` with `keepBlazeData=true` keeps the state. `keepBlazeData=false` loads the seed data again.

## Results

Measured on 2026-11-30.

| Target | Result |
| --- | --- |
| The virtual service, `build.py test` | 23 passed in 11 s (4 runs: after `apply`, after a second `apply`, after `reset`, after two more resets) |
| perfectum-api in memory (`PORT=18999 python -m app`) | 23 passed in 0.2 s |
| The same 17 calls on both sides (sign-in, refill, albuterol refill, unknown ids, book with quotes and a new line in the notes, cancel, read, the token of another patient, a bad token, an unknown patient, the record, reset) | The same status and body on both sides. Only the correlation ids differ. |
| `./build.py reset --date 2026-12-01`, then the record of p02 | `seededOn` 2026-12-01; the appointment dates, lab dates and prescription dates moved by one day |
| `./build.py apply` | First run 3 min 28 s (138 transactions, 130 actions, deploy). A run with no change: 2 min 27 s, no configure. |

## Cost

A running virtual service uses the SV allowance of the account. `perfectum-patient-api` is left `RUNNING`. Stop it
with `./build.py stop` when no environment uses it. The SV MCP documentation says that the state stays after a stop
and comes back on the next deploy (not measured here). After a start, select **Reseed** in Demo Control (the command
`./build.py reset`) to begin from the seed.
