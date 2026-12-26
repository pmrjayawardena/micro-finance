# Audit

Part 1 covers the old system. Part 2 is a second audit, of the new one.

# Part 1: the old system

Reviewed: `main` at commit `5c0d81c` (the only commit in the repository). Backend logic read closely; frontend reviewed by route and API call. File references are to `backend-nest/src` unless stated.

## Would lose or misstate money

| # | Problem | Where | Now |
| --- | --- | --- | --- |
| 1 | **Loans could never leave "pending".** There was no approve, reject or pay-out endpoint. Reports count only "active" loans, so they stayed empty for loans created in the app. | `loans/loans.controller.ts` | Apply, approve, pay out, repay, close, write off |
| 2 | **All of a payment went to "principal".** The interest split read `outstandingInterest`, a field loans never had, so interest paid was always 0. | `repayments/repayments.service.ts` | Split per installment |
| 3 | **Money collected at meetings never reached the loans.** It was saved as a "contribution" on the attendance record only. | `centres/centres.service.ts` | Each amount posts as a receipt |
| 4 | **Overpayment was accepted.** The excess was silently not credited to anything. | `repayments.service.ts` | Refused, showing the balance |
| 5 | **A double click recorded two payments,** and two payments at once could overwrite each other's effect; nothing ran in a transaction. | `repayments.service.ts` | One receipt per submission, row locks, transactions |
| 6 | **Undoing a payment deleted it,** left a closed loan closed, and left the centre's collection total too high. | `repayments.service.ts` | Reversal, with reason |
| 7 | **Weekly loans showed a monthly schedule.** Custom terms were also ignored: the schedule used the product's term. | `loans.service.ts` `generateSchedule` | One schedule engine, saved with the loan |
| 8 | Expected installment assumed 12 payments for every loan. | `repayments.service.ts` | Actual schedule |
| 9 | Interest was missing from group shares, and shares did not have to add up to the loan. | `loans.service.ts` | Shares must add up |
| 10 | Processing and insurance fees were stored on products but never charged. | `loan-products` | Deducted at pay-out |
| 11 | Loan limits on products were not checked. | `loans.service.ts` | Enforced |

## Reports showed invented numbers

| # | Problem | Where |
| --- | --- | --- |
| 12 | Dashboard collection rate was always 98.2% and PAR always 1.8%; growth rates were fixed too. "Disbursed this month" was the total ever lent. | `dashboard/dashboard.service.ts` |
| 13 | PAR trend, centre repayment rates and "top centres" used `Math.random()`. | `reports/reports.service.ts` |
| 14 | Officer performance returned two made-up officers. | `reports/reports.service.ts` |
| 15 | Overdue amount was 10% of the balance, whatever was missed. `daysOverdue` was never updated, so the late-payment report stayed empty. | `loans/loans.service.ts` |
| 16 | `nextPaymentDate` never moved after a payment, so good payers would have appeared overdue. | `repayments.service.ts` |

All figures now come from the schedule and dated receipts. Past months are rebuilt from dated receipts.

## Anyone could get in

| # | Problem | Where |
| --- | --- | --- |
| 17 | **Anyone could register as an administrator** without signing in: `POST /auth/register` accepted a role. | `auth/auth.controller.ts` |
| 18 | Client list and details, staff, branches, centres, the dashboard and every report were readable without signing in. Clients could also be created. | `clients`, `users`, `centres`, `dashboard`, `reports` |
| 19 | Any signed-in user could run the Excel import, which created working accounts with the passwords `officer123` and `system123`. | `imports` |
| 20 | Roles existed but were never checked: any signed-in user could delete all clients, loans and payments. | `admin/admin.controller.ts` |
| 21 | Sign-in tokens were signed with the fixed text `secretKey` if none was set, and kept where page scripts can read them. | `auth/auth.module.ts` |
| 22 | The AI key was put into the browser's code, readable by any visitor. | `frontend-next/src/services/ai.service.ts` |
| 23 | No password lockout, no audit trail, no branch separation. | |
| 24 | Database password and default admin login (`admin123`) are written in the repository. | `docker-compose.yml`, `*.js` scripts |

## Broken or missing

- A centre's meeting day was never saved: the form sent `day`, the database expected `dayOfWeek`.
- GPS location sent with a new meeting was dropped (saved under a name the database ignored).
- A client's centre was stored in two places that could disagree.
- Clients, products and centres had no working edit path in several cases; meeting export said "coming soon"; the profile page showed sample activity.
- Write-offs and accounting had database tables but no screens or endpoints.
- `docker-compose.yml` pointed at folders that do not exist.
- 2 of 107 automated tests failed.

## Where each old feature is now

| Old | New |
| --- | --- |
| Dashboard | `/` |
| Clients, groups, centres, members | `/clients`, `/groups`, `/centres` |
| Meetings, attendance, GPS, calendar, meeting reports, export | `/meetings`, `/meetings/report` |
| Individual and group loans, schedules | `/loans` |
| Loan products and rate tiers | `/products` |
| Calculator | `/calculator` |
| Collections, undo payment | `/collections`, and Reverse on a loan |
| Performance, risk, PAR, non-payment, collection reports | `/reports` |
| Excel import, branches, staff | `/imports`, `/branches`, `/staff` |
| Profile and settings | `/settings` |
| AI assistant | `/assistant`, shown when a server key is set |
| Data generator, clear all data | Demo data on first run. The delete-everything button is gone on purpose. |

Left out: template demo pages (forms, tables, buttons, sample charts), and settings that did nothing (notifications, two-factor, photo upload).

New: approvals, pay-out, write-offs, accounting, audit trail, printable receipts, three languages.

## Not included yet

- Savings accounts. Taking deposits is legally restricted, so get advice on your licence first.
- Sending data to CRIB, and returns for the new Authority: their formats have to come from them.
- Mobile money and bank links, a borrower app, and starting new work with no signal (a meeting sheet already open does survive one).
- Moving data over from the old MongoDB database
- Accrual accounting
- Reducing the interest when a loan is paid off early: the borrower pays all remaining interest. This was confirmed as the company's policy on 26 December 2026, so it stays.

# Part 2: the new system, second audit

Checked by sending invalid and hostile input to the API, trying each role against pages it should not reach, walking through unusual but possible situations, and loading 6,000 loans with about 112,000 payments.

| # | Found | Fixed |
| --- | --- | --- |
| 1 | A client blocked after applying could still be approved and paid out | Checked again at approval and at pay-out, for every member of a group loan |
| 2 | On the collection sheet, a client made inactive disappeared, but the amount due on their loan was still submitted unseen | Anyone who still owes stays on the sheet |
| 3 | People under 18 could be given loans | Borrowers must be 18, with a date of birth on record |
| 4 | Any officer could date a payment as far back as they liked, hiding late payments | Seven days for officers; older dates need a manager, accountant or administrator |
| 5 | Past months could be changed at any time | Accountants can close a period. Nothing can be dated in it, and only an administrator can reopen it |
| 6 | The first installment could be set decades ahead | Must be within a year of pay-out |
| 7 | With 6,000 loans the dashboard took 5.5 seconds, and the performance and PAR reports 3.5 to 5 | Under 1 second. New and old calculations gave identical results on 34,222 loan positions |
| 8 | Impossible record numbers and some characters caused a server error | Clean "not found" or "not valid" answers |
| 9 | Reports accepted a range of thousands of years | Three years at most |
| 10 | Inactive centres and branches accepted new clients, groups and meetings; a centre with open loans could be switched off | Both refused |
| 11 | A write-off request stayed open after the loan was paid in full | Settled automatically |
| 12 | A language chosen on the sign-in page was replaced by the account's saved one | The choice is kept and saved |
| 13 | If a page failed, staff saw a blank screen | A message with a retry button |
| 14 | Birth dates in the future were accepted | Refused |

Fixes 1 to 6, 8, 10, 11 and 12 each have an automated test.

In month-by-month figures, reversed payments are left out as if they had never been made.

# Part 3: compared with other systems and the law, December 2026

Compared with Mifos X / Apache Fineract, Musoni, Loandisk and Sri Lankan products, using what they publish. Legal points come from the published Bill and news reports, not the final Act or a lawyer.

| Gap | Now |
| --- | --- |
| Interest could pass the amount lent | Refused on products, applications, approval and pay-out |
| Real yearly cost not shown | Worked out with fees, shown before applying and printed on the agreement |
| No agreement | Printed in the borrower's language from the loan's own figures. **A lawyer must review the wording** |
| Pay-out could use other dates than those signed | New dates need a new agreement |
| No check that the borrower can pay | Income, spending and other loans recorded; approving beyond them needs a reason |
| No statement, no complaints register | Both added |
| No late fees, guarantors or rescheduling | Added |
| Money after a write-off could not be recorded | Recorded as recovered income |
| No ID or document files | Photos and PDFs, checked by content, own branch only, every opening recorded |
| No text messages | Pay-out, receipt, reminder and late notice in three languages; off until an account is set |
| Cash handed in was never compared with receipts | Daily count by a second person |
| Password only | Two-step sign-in with recovery codes |
| A lost signal lost the meeting sheet | Entries stay on the phone and can be sent again |
| No way to give a person their own data | One file with everything held about them |

## Before real money goes in

1. A lawyer checks the agreement, and your licence position under Act No. 9 of 2026. Its main parts had not started when this was written.
2. Personal Data Protection Act duties start on 1 January 2027: a privacy notice, how long you keep data, and who is responsible.
3. An outside security test.
4. Sinhala and Tamil read by staff who speak them.
5. A real server with HTTPS, daily backups kept elsewhere, and a restore you have tried. The Docker setup has not been run yet.
6. A month alongside your present records in one branch, with the totals compared every week.

## Test run, 26 December 2026

- All 92 API actions refused without signing in; 132 role and action pairs that should be forbidden were refused; 60 attempts to reach another branch's records failed.
- 464 hostile inputs: no crash.
- 40 people working at once for 90 seconds, paying, reversing, rescheduling, forgiving fees and writing off the same loans: 20,323 requests, none failed on the server, 99% answered in about half a second. Afterwards nine money checks agreed exactly: receipts, schedules, fees, loan balances and the ledger.
- The production build over HTTPS: secure cookies, forced first password change, limited password guessing. It did not tell browsers to insist on HTTPS; it does now.
- Not tested: the Docker images themselves, real text messages, and anything only an outside tester would think of.


## Part 4: second comparison with the old code (26 December 2026)

Every old screen, field and formula was read again and compared with this version.

**Calculations.** The old loan formula and the new one were run on 1,260 combinations of amount, rate, term, method and frequency. Flat interest is the same to the cent. Reducing-balance totals differ by at most 0.16%, because installments are now whole rupees.

**Missing before, added now**
- Loans: a rate agreed for one loan (shown to the approver beside the usual rate, legal limit still applies), purpose per group member, principal left in the schedule, next due date and product in the list, totals above the list, on time or days late and notes on each payment, applying straight from the calculator.
- Centres: backup officer, description, meeting length, suspended status, paid out, collected and repayment rate, several members added at once.
- Groups: forming status (fewer than three members), own meeting day and venue, description, joining date, loans made, paid out and balance.
- Meetings: end time, officer and venue per meeting, arrival time, note per person, all present or all absent, member search, attendance corrections with an audit record, photos, map link, warning for a rough GPS reading, date filters and totals.
- Reports: risk bands and worst loans, PAR 7, late list with risk and a 15-day filter, month table, average receipt, average days late, day-by-day change, meeting trends by week, month or quarter, comparison of centres, problems raised, adjustable absence limit.
- Others: branch manager, towns by district, client district and town, client photo, centres on the staff list, each officer's own figures, first-steps list on an empty system.

**Left out on purpose**
- Deleting centres, branches, products and meetings: they are made inactive or cancelled so history survives.
- Old pages that saved nothing: profile setup, most settings tabs, sample profile figures, template form and table pages, product examples.
- Random or placeholder figures in old reports: replaced by real ones.
- The assistant button on every page (it has its own page), the GPS position of single payments (the old system had a field but no screen), and the approval flag on large payments (it approved everything).

## Part 5: the first real client workbook (26 December 2026)

A client's month-end workbook was imported as a test. Before the fixes below, more than half its centres were refused, and one month's smaller loans would have been read as zero.
- Formulas that work out to zero are read as zero.
- The two loan-size columns are recognised whatever sizes the heading lists. A missing column is reported.
- Any sheet in the workbook can be chosen; the date is taken from the sheet's name when it gives a month and year.
- Totals and workings under the list are left out, and the total row is compared with the rows read.
- Each row's closing balance and daily figures are checked.
- The meeting day of new centres is worked out from the days they pay on.

Every stored total equals the workbook. The client's file and figures are not kept in this repository.

## Part 6: loan length and rate set freely (26 December 2026)

- Repaid daily, weekly, every two weeks or monthly. Daily loans can skip Sundays or weekends.
- Length in months or as an exact number of installments, up to 1,000.
- The rate can be for a year, a month or the whole loan. A rate for the whole loan needs flat interest.
- Set on the product; length, rhythm and rate can be changed on a single loan. The agreement states what the rate is for and the real yearly cost.
- Daily loans get no text before each installment, and one text when they fall behind.
- Existing loans keep exactly the same schedules.
