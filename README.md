# Microfinance

Clients, borrowing groups, centre meetings, loans, collections, reports and accounts for a Sri Lankan microfinance company, in English, Sinhala and Tamil.

## Try it on your computer

Needs Node.js 20.9 or later. No database to install.

- **Mac:** double-click `start.command`. If macOS blocks it, right-click it and choose Open.
- **Anything else:** `npm ci`, then `node scripts/start.mjs --demo`

Then open http://localhost:3000. The first run takes a few minutes. Demo accounts all use the password `Demo12345678`:

| Email | Role | Try |
| --- | --- | --- |
| admin@demo.lk | Administrator | Everything |
| manager@demo.lk | Branch manager, Kurunegala (Sinhala) | Approving a waiting loan |
| manager.jaffna@demo.lk | Branch manager, Jaffna (Tamil) | Sees Jaffna only |
| officer@demo.lk | Loan officer | Adding a client and a loan |
| field@demo.lk | Field officer (Sinhala) | Today's collection sheet, on a phone |
| accounts@demo.lk | Accountant | Paying out an approved loan, trial balance |

To start again with fresh demo data, stop the app and delete the database folder: `~/Library/Application Support/micro-finance-v2` when started with `start.command`, or `data` otherwise.

## Go live

Needs a Linux server with Docker and a domain name pointing at it.

1. Copy `.env.example` to `.env` and fill in `DOMAIN` and `POSTGRES_PASSWORD`.
2. `docker compose up -d --build`
3. Create the first administrator:
   `docker compose exec -e ADMIN_PASSWORD='a-temporary-password-1' api node dist/cli/create-admin.js you@example.com First Last`
4. Sign in, turn on two-step sign-in, and fill in the company details (both in Settings). Then add branches, staff, loan products and centres, in that order.
5. In Accounting, post your opening balances as a journal entry.
6. Run `scripts/backup.sh` daily from cron and copy the files off the server. Restore with
   `docker compose exec -T db pg_restore -U microfinance -d microfinance --clean --if-exists < backups/FILE.dump`

   Try a restore on another machine before you rely on it. Backups hold ID photos, so keep them encrypted.
7. For text messages, open an account with Notify.lk or Text.lk, get a sender name approved, and set the `SMS_` values in `.env`.

Never load demo data on a live system: its passwords are public.

## Rules the system enforces

- Whoever enters a loan or write-off request cannot approve it.
- Staff outside head office see only their own branch.
- A payment covers the oldest installment first, interest before principal. It can never exceed what is owed.
- Interest can never be more than the amount lent, and late fees stop at the same limit (Act No. 9 of 2026).
- Money is paid out only after the agreement is signed, on the dates in it. Changing dates later needs the borrower's written consent and adds no interest.
- If the borrower's month does not cover the loan, the person approving it has to explain why.
- Late fees are charged once per missed installment, after the days of grace, and are paid after installments. Loans made before fees were set on a product have none.
- Nobody counts the cash they collected themselves.
- Opening someone's documents is recorded in the audit trail.
- Payments are reversed, never deleted. Ledger and audit entries cannot be changed, even in the database.
- Installments are rounded up to a whole rupee; the last one takes up the difference.
- Borrowers must be 18 or older and active, both when a loan is approved and when it is paid out.
- Officers can date a payment up to seven days back. Nothing can be dated in a closed period (Accounting, Close period).
- Dates follow Sri Lankan time.
- Interest is counted as income when it is received (cash basis).

## For developers

| Path | What |
| --- | --- |
| `apps/api` | NestJS API. `src/domain` holds the money, date and NIC rules, `src/db/schema.ts` the tables, `src/modules` the endpoints |
| `apps/web` | Next.js app. `src/i18n/messages.ts` holds every text in all three languages |
| `docs/AUDIT.md` | What was wrong in the old system and what changed |

`npm run dev` rebuilds on change. `npm test` runs all tests. After editing the schema: `npm run db:generate -w apps/api`. Money is stored as whole cents and rates as basis points (15% = 1500).

## A free demo online (Render and Neon)

For trying the app out with made-up data. Not for real borrowers: the free server sleeps, and nothing backs up the data for you.

1. On neon.com create a project in Singapore and copy its connection string (direct, not pooled).
2. On render.com choose New, then Blueprint, and pick this repository. `render.yaml` holds the settings.
3. Paste the connection string as `DATABASE_URL` and choose a `DEMO_PASSWORD` of your own (10 characters or more).
4. Open the address Render shows and sign in as `admin@demo.lk` with that password.

For real use, run `docker compose` on a paid server as described above.
