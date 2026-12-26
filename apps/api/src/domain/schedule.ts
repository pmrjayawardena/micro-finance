import { addDays, addMonths, daysBetween, weekday } from './dates';

export type Frequency = 'daily' | 'weekly' | 'biweekly' | 'monthly';
export type InterestType = 'flat' | 'reducing_balance';
export type LoanTerms = { principal: number; rateBps: number; termMonths: number; frequency: Frequency; interestType: InterestType; firstRepaymentOn: string; termCount?: number | null; rateBasis?: RateBasis; dailyDays?: number };
export type RateBasis = 'year' | 'month' | 'loan';
export const MAX_INSTALLMENTS = 1000;
export type ScheduleRow = { number: number; dueOn: string; principal: number; interest: number; total: number; balance: number };

const RUPEE = 100;
const upToRupee = (c: number) => Math.ceil(c / RUPEE - 1e-9) * RUPEE;

/** Installments in a year. Daily loans count only the days on which money is collected. */
export const perYear = (f: Frequency, dailyDays = 6) => (f === 'daily' ? (dailyDays === 7 ? 365 : dailyDays * 52) : { weekly: 52, biweekly: 26, monthly: 12 }[f]);
export const installmentCount = (termMonths: number, f: Frequency, dailyDays = 6) => Math.max(1, Math.round((termMonths / 12) * perYear(f, dailyDays)));
export const countOf = (t: Pick<LoanTerms, 'termMonths' | 'frequency' | 'termCount' | 'dailyDays'>) => t.termCount ?? installmentCount(t.termMonths, t.frequency, t.dailyDays);
/** The nearest whole months to a number of installments, for lists and reports. */
export const monthsOf = (count: number, f: Frequency, dailyDays = 6) => Math.min(120, Math.max(1, Math.round((count * 12) / perYear(f, dailyDays))));

/** Every due date. A daily loan skips the days nobody collects. */
export function dueDates(first: string, n: number, f: Frequency, dailyDays = 6): string[] {
  if (f !== 'daily') return Array.from({ length: n }, (_, i) => (f === 'monthly' ? addMonths(first, i) : addDays(first, i * (f === 'weekly' ? 7 : 14))));
  const rest = (d: string) => (dailyDays < 7 && weekday(d) === 'sunday') || (dailyDays < 6 && weekday(d) === 'saturday'), out: string[] = [];
  for (let d = first; out.length < n; d = addDays(d, 1)) if (!rest(d)) out.push(d);
  return out;
}

/**
 * Builds the full schedule in whole cents. Installments are rounded up to a whole rupee so officers
 * can collect cash; the last installment takes up the difference. The principal column always sums
 * exactly to the principal, and every row's total equals principal + interest.
 */
export function buildSchedule(t: LoanTerms): ScheduleRow[] {
  const n = countOf(t);
  return t.interestType === 'flat' ? flat(t, n) : reducing(t, n);
}

/** Yearly and monthly rates run for the length of the loan. A rate for the whole loan is charged once. */
function flatInterest(t: LoanTerms) {
  if (t.rateBasis === 'loan') return Math.round((t.principal * t.rateBps) / 10_000);
  const yearly = t.rateBasis === 'month' ? t.rateBps * 12 : t.rateBps;
  return t.termCount ? Math.round((t.principal * yearly * t.termCount) / (10_000 * perYear(t.frequency, t.dailyDays))) : Math.round((t.principal * yearly * t.termMonths) / (10_000 * 12));
}
function flat(t: LoanTerms, n: number): ScheduleRow[] {
  return splitEvenly(t.principal, flatInterest(t), n, t.firstRepaymentOn, t.frequency, t.dailyDays);
}

/** Shares fixed amounts of principal and interest over n equal installments. */
export function splitEvenly(principalTotal: number, totalInterest: number, n: number, first: string, frequency: Frequency, dailyDays = 6): ScheduleRow[] {
  const total = principalTotal + totalInterest;
  let per = upToRupee(total / n);
  if (per * (n - 1) >= total) per = Math.floor(total / n);
  const rows: ScheduleRow[] = [], dates = dueDates(first, n, frequency, dailyDays);
  let principalLeft = principalTotal, interestLeft = totalInterest;
  for (let i = 0; i < n; i++) {
    const last = i === n - 1;
    const interest = last ? interestLeft : Math.min(interestLeft, Math.round((per * totalInterest) / total));
    const principal = last ? principalLeft : Math.min(principalLeft, per - interest);
    principalLeft -= principal; interestLeft -= interest;
    rows.push({ number: i + 1, dueOn: dates[i], principal, interest, total: principal + interest, balance: principalLeft });
  }
  return rows;
}

function reducing(t: LoanTerms, n: number): ScheduleRow[] {
  const r = (t.rateBasis === 'month' ? t.rateBps * 12 : t.rateBps) / 10_000 / perYear(t.frequency, t.dailyDays), dates = dueDates(t.firstRepaymentOn, n, t.frequency, t.dailyDays);
  const exact = r === 0 ? t.principal / n : (t.principal * r) / (1 - Math.pow(1 + r, -n));
  const attempt = (per: number, strict: boolean): ScheduleRow[] | null => {
    const rows: ScheduleRow[] = [];
    let left = t.principal;
    for (let i = 0; i < n; i++) {
      const last = i === n - 1;
      const interest = Math.round(left * r);
      const principal = last ? left : Math.max(0, Math.min(left, per - interest));
      if (strict && !last && principal >= left) return null; // rounding up would finish the loan early
      left -= principal;
      rows.push({ number: i + 1, dueOn: dates[i], principal, interest, total: principal + interest, balance: left });
    }
    return rows;
  };
  return attempt(upToRupee(exact), true) ?? attempt(Math.floor(exact), false)!;
}

/**
 * The yearly rate that makes the installments worth exactly what the borrower received, so fees taken at
 * pay-out count as part of the cost. Compounded yearly, by actual days. Null when it cannot be worked out.
 */
export function effectiveRateBps(received: number, paidOutOn: string, rows: { dueOn: string; principal: number; interest: number }[]): number | null {
  const pays = rows.map((r) => ({ years: daysBetween(paidOutOn, r.dueOn) / 365, amount: r.principal + r.interest }));
  if (received <= 0 || pays.some((p) => p.years <= 0) || pays.reduce((s, p) => s + p.amount, 0) < received) return null;
  const worth = (x: number) => pays.reduce((s, p) => s + p.amount / Math.pow(1 + x, p.years), 0);
  let lo = 0, hi = 1;
  while (worth(hi) > received) { hi *= 2; if (hi > 1e5) return null; }
  for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (worth(mid) > received) lo = mid; else hi = mid; }
  return Math.min(2_000_000_000, Math.round(((lo + hi) / 2) * 10_000));
}
/** What the installments come to in a month. */
export const monthlyPayment = (rows: { principal: number; interest: number }[], f: Frequency, dailyDays = 6) => Math.min(rows.reduce((s, r) => s + r.principal + r.interest, 0), Math.round((Math.max(...rows.map((r) => r.principal + r.interest)) * perYear(f, dailyDays)) / 12));

export const totalInterest = (rows: ScheduleRow[]) => rows.reduce((s, r) => s + r.interest, 0);
export const feeAmount = (principal: number, bps: number) => Math.round((principal * bps) / 10_000);

export function rateForAmount(p: { rateBps: number; tiers: { minAmount: number; maxAmount: number; rateBps: number }[] }, amount: number): number {
  return p.tiers.find((x) => amount >= x.minAmount && amount <= x.maxAmount)?.rateBps ?? p.rateBps;
}

export type OpenInstallment = { id: number; number: number; dueOn: string; principal: number; interest: number; principalPaid: number; interestPaid: number };

/** Oldest installment first; within an installment, interest before principal. */
export function allocatePayment(rows: OpenInstallment[], amount: number) {
  let left = amount;
  const out: { installmentId: number; principal: number; interest: number }[] = [];
  for (const r of [...rows].sort((a, b) => a.number - b.number)) {
    if (left <= 0) break;
    const interest = Math.min(left, r.interest - r.interestPaid); left -= interest;
    const principal = Math.min(left, r.principal - r.principalPaid); left -= principal;
    if (interest || principal) out.push({ installmentId: r.id, principal, interest });
  }
  return { allocations: out, unallocated: left };
}
