# Care Console - Customer 360 shows the CRM tier, the vehicles and an alert

Owner: Customer Care team.

An agent opens the customer and sees the CRM tier, both vehicles and the baseline alert.

Start URL: `{{CARE_URL}}` (see [README.md](README.md)). The steps are the same for classic and next.

## Preconditions

- Baseline pack is READY: CRM tier GOLD, vehicles Aurora and Solace, alert "Charge complete".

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
| 8 | A | On the customer search page, type "Alex Rivera" into the search field to the left of the "Search" button |
| 9 | A | Start the search with the "Search" button |
| 10 | A | Wait up to 20 seconds until the search results show the customer "Alex Rivera" |
| 11 | A | Open the Customer 360 of the customer with the "Alex Rivera" link in the search results |
| 12 | A | Wait up to 30 seconds until the page heading shows "Alex Rivera" and the "Vehicles" section shows "Aurora" |
| 13 | V | Verify the page shows the CRM tier "GOLD" |
| 14 | V | Verify the "Vehicles" section shows the vehicle "Aurora" |
| 15 | V | Verify the "Vehicles" section shows the vehicle "Solace" |
| 16 | A | Scroll down until the "Alerts" section shows the alert "Charge complete" |
| 17 | V | Verify the "Alerts" section shows the alert "Charge complete" |
| 18 | A | Sign out with the "Sign out" button at the top of the page |
| 19 | A | Wait up to 20 seconds until the "Agent sign-in" page shows the "Sign in" button |

## Expected results

- The page shows the CRM tier "GOLD".
- The "Vehicles" section shows the vehicle "Aurora".
- The "Vehicles" section shows the vehicle "Solace".
- The "Alerts" section shows the alert "Charge complete".
- The scenario ends on the "Agent sign-in" page.

## State after the run

Nothing changes on the server. The scenario signs out.
