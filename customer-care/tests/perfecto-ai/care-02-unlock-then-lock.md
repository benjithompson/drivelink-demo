# Care Console - Agent unlocks the Aurora, then locks it

Owner: Customer Care team.

An agent sends Unlock and sees Unlocked, then sends Lock and sees Locked. The car ends locked.

Start URL: `{{CARE_URL}}` (see [README.md](README.md)). The steps are the same for classic and next.

## Preconditions

- Baseline pack is READY.
- The Aurora (DLEV26AURA0000101) is online. Its start state can be Locked or Unlocked: the scenario sends Unlock first and ends with Lock.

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
| 8 | A | On the customer search page, type "DLEV26AURA0000101" into the search field to the left of the "Search" button |
| 9 | A | Start the search with the "Search" button |
| 10 | A | Wait up to 20 seconds until the search results show the customer "Alex Rivera" |
| 11 | A | Open the Customer 360 of the customer with the "Alex Rivera" link in the search results |
| 12 | A | Wait up to 30 seconds until the page heading shows "Alex Rivera" and the "Vehicles" section shows "Aurora" |
| 13 | A | In the "Vehicles" section, select the vehicle "Aurora" |
| 14 | A | Wait up to 20 seconds until the "Live status" section and the "Remote commands" section show for "Aurora" |
| 15 | A | In the "Remote commands" section, send the unlock command with the "Unlock" button |
| 16 | A | Wait up to 60 seconds until the "Remote commands" section shows the command status "Succeeded" |
| 17 | A | Wait up to 30 seconds until the lock state in the "Live status" section is "Unlocked" |
| 18 | V | Verify the lock state in the "Live status" section is "Unlocked" |
| 19 | A | In the "Remote commands" section, send the lock command with the "Lock" button |
| 20 | A | Wait up to 60 seconds until the lock state in the "Live status" section is "Locked" |
| 21 | V | Verify the lock state in the "Live status" section is "Locked" |
| 22 | V | Verify the "Remote commands" section shows the command status "Succeeded" |
| 23 | A | Sign out with the "Sign out" button at the top of the page |
| 24 | A | Wait up to 20 seconds until the "Agent sign-in" page shows the "Sign in" button |

## Expected results

- The lock state in the "Live status" section is "Unlocked".
- The lock state in the "Live status" section is "Locked".
- The "Remote commands" section shows the command status "Succeeded".
- The scenario ends on the "Agent sign-in" page.

## State after the run

The car ends locked (the Lock command is the restore step). Each command adds a CRM case note and an alert; the UI cannot delete them.
