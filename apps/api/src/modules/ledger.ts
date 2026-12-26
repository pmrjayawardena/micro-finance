import { eq, inArray } from 'drizzle-orm';
import { AppError } from '../common/errors';
import type { Tx } from '../db/client';
import { accounts, books, journalLines, journals } from '../db/schema';

export type AccountKey = 'cash' | 'bank' | 'loans_receivable' | 'insurance_payable' | 'capital' | 'interest_income' | 'fee_income' | 'late_fee_income' | 'recoveries' | 'loan_losses' | 'operating_expenses';
export type Line = { account: AccountKey; debit?: number; credit?: number };
export const moneyAccount = (method: string): AccountKey => (method === 'cash' ? 'cash' : 'bank');

export async function assertOpenPeriod(tx: Tx, postedOn: string) {
  // Shared lock: posting and closing the month cannot slip past each other.
  const [b] = await tx.select().from(books).where(eq(books.id, 1)).for('share');
  if (b?.closedThrough && postedOn <= b.closedThrough) throw new AppError('PERIOD_CLOSED', 409, { date: b.closedThrough });
}

export async function post(tx: Tx, me: { id: number }, j: { postedOn: string; description: string; kind: 'disbursement' | 'repayment' | 'reversal' | 'write_off' | 'recovery'; reference: string; branchId: number }, lines: Line[]) {
  await assertOpenPeriod(tx, j.postedOn);
  const real = lines.filter((l) => (l.debit ?? 0) !== 0 || (l.credit ?? 0) !== 0);
  const [entry] = await tx.insert(journals).values({ ...j, createdBy: me.id }).returning({ id: journals.id });
  const accts = await tx.select({ id: accounts.id, key: accounts.key }).from(accounts).where(inArray(accounts.key, real.map((l) => l.account)));
  const byKey = new Map(accts.map((a) => [a.key, a.id]));
  await tx.insert(journalLines).values(real.map((l) => ({ journalId: entry.id, accountId: byKey.get(l.account)!, debit: l.debit ?? 0, credit: l.credit ?? 0 })));
  return entry.id;
}
