# Care Console - Agent logs a CRM case and sees it in the list

Owner: Customer Care team.

An agent logs a CRM case with a unique subject and finds it in the CRM cases of the customer.

Start URL: `{{CARE_URL}}` (see [README.md](README.md)). The steps are the same for classic and next.

## Preconditions

- Baseline pack is READY.
- {{RUN_ID}} is replaced with a value that is unique per run (for example the UTC time 20261121T0130Z) before the upload or by a run parameter.

## Steps

A = action, V = validation. Use the steps verbatim.

| # | Type | Step |
| --- | --- | --- |
| 1 | A | Open the web page "{{CARE_URL}}" |
| 2 | A | If a "Sign out" button shows at the top of the page, sign out with the "Sign out" button |
| 3 | A | Wait up to 20 seconds until the "Agent sign-in" page shows the "Email" field, the "Password" field and the "Sign in" button |
| 4 | A | On the "Agent sign-in" page, type "agent@drivelink.test" into the "Email" field |
| 5 | A | On the "Agent sign-in" page, type "care-demo" into the "Password" field |
| 6 | A | Sign in with the "Sign in" button below the "Password" field |
| 7 | A | Wait up to 20 seconds until the customer search page shows a search field and the "Search" button |
| 8 | A | On the customer search page, type "alex.rivera@drivelink.test" into the search field to the left of the "Search" button |
| 9 | A | Start the search with the "Search" button |
| 10 | A | Wait up to 20 seconds until the search results show the customer "Alex Rivera" |
| 11 | A | Open the Customer 360 of the customer with the "Alex Rivera" link in the search results |
| 12 | A | Wait up to 30 seconds until the page heading shows "Alex Rivera" and the "Vehicles" section shows "Aurora" |
| 13 | A | Scroll down until the "Log a case" form shows the "Subject" field |
| 14 | A | In the "Log a case" form, type "Perfecto AI case {{RUN_ID}}" into the "Subject" field |
| 15 | A | In the "Log a case" form, type "Logged by the Perfecto AI scenario." into the "Description" field |
| 16 | A | Log the case with the "Log case" button below the "Description" field |
| 17 | A | Wait up to 30 seconds until the "CRM cases" section lists the case "Perfecto AI case {{RUN_ID}}" |
| 18 | V | Verify the "CRM cases" section lists the case "Perfecto AI case {{RUN_ID}}" |
| 19 | A | Sign out with the "Sign out" button at the top of the page |
| 20 | A | Wait up to 20 seconds until the "Agent sign-in" page shows the "Sign in" button |

## Expected results

- The "CRM cases" section lists the case "Perfecto AI case {{RUN_ID}}".
- The scenario ends on the "Agent sign-in" page.

## State after the run

Not restorable in the UI: the CRM case stays. The unique subject keeps the runs apart. A data pack teardown removes the cases of a pack; the baseline pack keeps them.
