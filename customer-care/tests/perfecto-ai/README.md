Owner: Customer Care team

# Care Console: Perfecto AI scenarios

These are plain-language test scenarios for Perfecto AI (Perforce Autonomous Testing). They describe only what a person sees on the screen: page names, section headings, field labels, button text and values. They use no selector, no `data-testid` and no `data-qa`. Thus one scenario set runs unchanged on both implementations of the Care Console:

| Target | Implementation | `{{CARE_URL}}` |
| --- | --- | --- |
| `classic` | Care Console 1.x, vanilla JS, served by `care-bff` | `<gateway>/care/?ui=classic` |
| `next` | Care Console 2.0, React 18 + Vite, served by `care-console-next` | `<gateway>/care/next/` |

The classic URL has `?ui=classic`. care-bff then sets the cookie `care_ui=classic` and redirects to `/care/`. Thus a `care_ui=next` cookie from an earlier session cannot send the classic run to next. See [../ab-comparison/README.md](../ab-comparison/README.md).

## Scenarios

| File | Scenario | Steps | State after the run |
| --- | --- | --- | --- |
| [care-01-sign-in-and-find-customer.md](care-01-sign-in-and-find-customer.md) | Agent signs in and finds the customer by email | 17 | No change |
| [care-02-unlock-then-lock.md](care-02-unlock-then-lock.md) | Agent unlocks the Aurora and sees "Unlocked", then locks it and sees "Locked" | 24 | The car ends locked. The start state can be locked or unlocked. |
| [care-03-customer-360-overview.md](care-03-customer-360-overview.md) | Agent opens the customer and sees the CRM tier, the vehicles and an alert | 19 | No change |
| [care-04-log-crm-case.md](care-04-log-crm-case.md) | Agent logs a CRM case with a unique subject and sees it in the list | 20 | One new CRM case (the UI cannot delete it) |

[scenarios.json](scenarios.json) is the machine-readable source for the upload: `scenarios[]` with `id`, `name`, `startUrl` (`{{CARE_URL}}`), `patName` (the scenario name in Autonomous Testing) and `steps[]` (`type`: `action` or `validation`, `text`). `autonomousTesting` holds the ids of the Autonomous Testing items. The `.md` files show the same steps for review. Change `scenarios.json` first, then the `.md` file.

Each scenario follows the phases of the `perfecto-ai-steps` rules:

1. Open the start URL.
2. Reach the start state: sign out when a session is left, then wait for the "Agent sign-in" page.
3. Sign in as the agent.
4. and 5. The journey, with a wait before each late result and one validation per fact.
6. Restore the state (scenario 2 ends with Lock).
7. Sign out and wait for the "Agent sign-in" page.

## Placeholders

| Placeholder | Value |
| --- | --- |
| `{{CARE_URL}}` | The start URL of the target (table above). In Autonomous Testing, write the full URL into step 1 before each run (see below). The runs of 2026-11-21 used `https://<tunnel-host>/care/` for classic: the Perfecto browser starts without a `care_ui` cookie, so `/care/` shows classic. |
| `{{RUN_ID}}` | Only in scenario 4. A value that is unique per run, for example the UTC time `20261121T0130Z`. Replace it before each run. Autonomous Testing has no run parameter for it. Without a unique value, the check "the list shows the case" can pass on a case of an earlier run. |

## How the scenarios run in Autonomous Testing

Autonomous Testing has no start URL per environment, and the browser starts on a blank page. Thus step 1 must name the URL. The A/B demo uses two web environments and one suite. Before each run, you write the URL of the target into step 1 of the four scenarios. All other steps stay the same.

These facts were measured on 2026-11-21:

| Fact | Evidence |
| --- | --- |
| An environment has no URL field. | The environment API accepts only `name`, `description`, `devices`, `web_devices`, `virtual_devices`, `pft_file_locator` and `load_config`. |
| The AI does not read the environment description or the application URL. | A probe run with step 1 "Open the start URL of the test environment" on the next environment opened `www.bmo.com`. The AI took that URL from the global `ai.txt` of the shared Perfecto cloud. |
| The scenario tools cannot make a CSV file. | `edit_scenario` has no file tool, so a `${CARE_URL}` column cannot be attached. |
| A scenario name can be too long. | `createScenario` failed with HTTP 500 for an 84-character name. A 46-character name worked. |

Do not run the two targets at the same time. Both targets use the same backend, and scenario 2 changes the lock state of the Aurora.

### Autonomous Testing items

All items are in the shared workspace 1021830 (account 1002130). Each name starts with "DriveLink Care Console".

| Item | Name | ID |
| --- | --- | --- |
| Application | DriveLink Care Console (web) | 461 |
| Environment | DriveLink Care Console – classic (Chrome on Windows 11) | 634 |
| Environment | DriveLink Care Console – next (Chrome on Windows 11) | 635 |
| Scenario 1 | DriveLink Care Console - Agent signs in and finds the customer | 2362 |
| Scenario 2 | DriveLink Care Console - Agent unlocks the Aurora, then locks it | 2363 |
| Scenario 3 | DriveLink Care Console - Customer 360 overview | 2375 |
| Scenario 4 | DriveLink Care Console - Agent logs a CRM case and sees it in the list | 2371 |
| Suite | DriveLink Care Console – A/B regression (scenarios 2362, 2363, 2371, 2375) | 777 |

The description of each environment holds its start URL, for people only.

State after the last run (2026-11-21 01:56 UTC): step 1 of each scenario opens the next URL, and `{{RUN_ID}}` in scenario 4 is `20261121T0150Z`.

### Run the A/B comparison again

1. Start the demo environment with random secrets, then run `platform/bin/env expose`. Note the public tunnel host.
2. If the tunnel host changed, edit the description of both environments (634 and 635) to the new start URLs. The tunnel URL changes each time `env expose` starts.
3. Set the classic target. With the Autonomous Testing `test_design` tool (`edit_scenario`), set step 1 of scenarios 2362, 2363, 2375 and 2371 to `Open the web page "https://<tunnel-host>/care/"`. In scenario 2371, replace the old run id in steps 14, 17 and 18 with a new UTC time, for example `20261121T0300Z`. Change no other text.
4. Read the four scenarios back. Compare each step with [scenarios.json](scenarios.json).
5. Run suite 777 on environment 634 (`execution`, `run_suite`). Wait until all four test runs end (about 5 minutes).
6. Set the next target. Set step 1 of the four scenarios to `Open the web page "https://<tunnel-host>/care/next/"`. In scenario 2371, set a new run id again.
7. Run suite 777 on environment 635. Wait until all four test runs end.
8. Read the results in Perfecto Smart Reporting (test names start with `DriveLink-Care-Console`). The Autonomous Testing analytics tool gives the status and the duration, but its report links can be wrong.

Upload the steps verbatim: do not rephrase, merge, split, add or drop a step. Two passes in a row are the bar for "stable".

The Perfecto browser must reach the gateway. Use the public tunnel URL of the environment (`platform/bin/env expose`, see [platform/README.md](../../../platform/README.md)). `env expose` refuses an environment with dev secrets, so start the demo environment with random secrets.

## Data dependency: the baseline pack

The scenarios use the fixed records of the baseline pack (ARCHITECTURE.md section 6). `platform/bin/env up` waits until the pack is `READY`.

| Record | Value |
| --- | --- |
| Agent | `agent@drivelink.test` / `care-demo`, name "Casey Morgan" |
| Customer | Alex Rivera, `alex.rivera@drivelink.test`, user id `usr-1001`, CRM tier `GOLD` |
| Vehicles | Aurora (`DLEV26AURA0000101`, EV), Solace (`DLGS25SLACE000202`, ICE) |
| Alert | "Charge complete" (Aurora) |

The baseline pack never expires. The scenarios add data that stays: CRM case notes and alerts for each command, and one CRM case per run of scenario 4. The checks look for one named item, so the extra rows do not change a result. `platform/bin/env reset` starts again with clean data.

## What is not migrated from the Selenium suite

The Selenium suite in [../perfecto-web/](../perfecto-web/) makes new data packs per run and checks attributes that no person sees. These checks are not in the plain-language scenarios:

| Selenium check | Why it is not migrated |
| --- | --- |
| `data-status="SUCCEEDED"` on the command progress | An attribute. Covered by the visible status "Succeeded" (scenario 2). |
| `data-action` values in the activity log | Attributes. Not part of these four scenarios. |
| New `agent` and `ev-owner` packs per run | An API setup. The scenarios use the baseline pack. |

## Status

Measured on 2026-11-21 in Autonomous Testing, Chrome 158 on Windows 11, 1920 x 1080: the four scenarios passed on classic (suite run 4569) and on next (suite run 4570), with the same steps. Each scenario passed one time on each target. Scenario 1 also passed one dry run on classic. See [../ab-comparison/README.md](../ab-comparison/README.md) for the table.
