# Care Console - Agent signs in and finds the customer

Owner: Customer Care team.

An agent signs in and finds the baseline customer by email. The Customer 360 opens.

Start URL: `{{CARE_URL}}` (see [README.md](README.md)). The steps are the same for classic and next.

## Preconditions

- Baseline pack is READY (agent agent@drivelink.test / care-demo, customer Alex Rivera, VIN DLEV26AURA0000101).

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
| 8 | V | Verify the top of the page shows the agent name "Casey Morgan" |
| 9 | A | On the customer search page, type "alex.rivera@drivelink.test" into the search field to the left of the "Search" button |
| 10 | A | Start the search with the "Search" button |
| 11 | A | Wait up to 20 seconds until the search results show the customer "Alex Rivera" |
| 12 | V | Verify the search results show the email "alex.rivera@drivelink.test" for "Alex Rivera" |
| 13 | A | Open the Customer 360 of the customer with the "Alex Rivera" link in the search results |
| 14 | A | Wait up to 30 seconds until the page heading shows "Alex Rivera" and the "Vehicles" section shows "Aurora" |
| 15 | V | Verify the page shows the VIN "DLEV26AURA0000101" |
| 16 | A | Sign out with the "Sign out" button at the top of the page |
| 17 | A | Wait up to 20 seconds until the "Agent sign-in" page shows the "Sign in" button |

## Expected results

- The top of the page shows the agent name "Casey Morgan".
- The search results show the email "alex.rivera@drivelink.test" for "Alex Rivera".
- The page shows the VIN "DLEV26AURA0000101".
- The scenario ends on the "Agent sign-in" page.

## State after the run

Nothing changes on the server. The scenario signs out.
