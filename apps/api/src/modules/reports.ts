import { Controller, Get, Inject, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { sql, type SQL } from 'drizzle-orm';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { branchScope, Can, CurrentUser, type Me } from '../common/auth';
import { RangeQuery, zId } from '../common/dto';
import { DB, type Db, rows } from '../db/client';
import { addDays, addMonths, monthEnd, monthStart, today } from '../domain/dates';

class ArrearsQuery extends createZodDto(z.object({ branchId: zId.optional(), centreId: zId.optional(), minDays: z.coerce.number().int().min(1).default(1) })) {}

type Scope = { branch: number | null; centre?: number | null };
const scoped = (s: Scope, t = 'l'): SQL => sql`${s.branch ? sql`and ${sql.raw(t)}.branch_id = ${s.branch}` : sql``} ${s.centre ? sql`and ${sql.raw(t)}.centre_id = ${s.centre}` : sql``}`;

/**
 * Each loan's position at the end of given days, rebuilt from dated receipts. Reversed payments are left out
 * throughout, as if never made. A loan is overdue from the day after its oldest unpaid installment.
 * Works forward from the few installments that were ever late and back from today's balances, so it stays fast as history grows.
 */
export const position = (days: string[], s: Scope) => sql`
  with days as (select d.day from (values ${sql.join(days.map((d) => sql`(${d}::date)`), sql`, `)}) d(day)),
  book as (select d.day, l.id, l.officer_id, l.centre_id, l.principal - l.principal_paid as owed_now from days d
    join loans l on l.disbursed_on <= d.day and (l.closed_on is null or l.closed_on > d.day) and l.status in ('active','closed','written_off') ${scoped(s)}),
  paid_since as (select d.day, r.loan_id, sum(r.principal) as principal from days d join repayments r on r.paid_on > d.day and r.reversed_at is null group by 1, 2),
  settled as (select a.installment_id, max(r.paid_on) as last_on from repayment_allocations a join repayments r on r.id = a.repayment_id where r.reversed_at is null group by 1),
  late as (select i.loan_id, i.due_on, case when i.principal_paid + i.interest_paid >= i.principal + i.interest then s.last_on end as settled_on
    from installments i left join settled s on s.installment_id = i.id
    where i.principal + i.interest > 0 and i.due_on < (select max(day) from days) and (i.principal_paid + i.interest_paid < i.principal + i.interest or s.last_on > i.due_on)),
  first_late as (select d.day, t.loan_id, min(t.due_on) as due_on from days d join late t on t.due_on < d.day and (t.settled_on is null or t.settled_on > d.day) group by 1, 2)
  select b.day, b.id, b.officer_id, b.centre_id, b.owed_now + coalesce(p.principal, 0) as outstanding, coalesce(b.day - f.due_on, 0) as days_overdue
  from book b left join paid_since p on p.day = b.day and p.loan_id = b.id left join first_late f on f.day = b.day and f.loan_id = b.id`;

/** Share of what fell due in the period that has been paid, by value. */
const repaymentRate = (from: string, to: string, s: Scope) => sql`
  select coalesce(sum(i.principal + i.interest),0)::float8 as due, coalesce(sum(i.principal_paid + i.interest_paid),0)::float8 as paid
  from installments i join loans l on l.id = i.loan_id where i.due_on between ${from} and ${to} ${scoped(s)}`;

const riskBand = (days: SQL) => sql`case when ${days} < 7 then 'low' when ${days} < 30 then 'medium' when ${days} < 90 then 'high' else 'critical' end`;
const pct = (a: number, b: number) => (b > 0 ? (a / b) * 100 : null);

@ApiTags('reports')
@Controller()
export class ReportsController {
  constructor(@Inject(DB) private db: Db) {}

  private async months(s: Scope, count = 6) {
    const t = today(), starts = Array.from({ length: count }, (_, i) => addMonths(monthStart(t), i - count + 1));
    const ends = starts.map((m) => (monthEnd(m) < t ? monthEnd(m) : t));
    const par = await rows<any>(this.db, sql`select day::text, sum(outstanding)::float8 as outstanding, coalesce(sum(outstanding) filter (where days_overdue > 30),0)::float8 as par30, coalesce(sum(outstanding) filter (where days_overdue > 90),0)::float8 as par90 from (${position(ends, s)}) x group by day`);
    const out = await rows<any>(this.db, sql`select to_char(l.disbursed_on,'YYYY-MM') as month, sum(l.principal)::float8 as amount, count(*)::int as n from loans l where l.disbursed_on >= ${starts[0]} ${scoped(s)} group by 1`);
    const back = await rows<any>(this.db, sql`select to_char(r.paid_on,'YYYY-MM') as month, sum(r.amount)::float8 as amount from repayments r where r.reversed_at is null and r.paid_on >= ${starts[0]} ${scoped(s, 'r')} group by 1`);
    const fell = await rows<any>(this.db, sql`select to_char(i.due_on,'YYYY-MM') as month, sum(i.principal + i.interest)::float8 as due, sum(i.principal_paid + i.interest_paid)::float8 as paid from installments i join loans l on l.id = i.loan_id where i.due_on >= ${starts[0]} and i.due_on < ${t} ${scoped(s)} group by 1`);
    return starts.map((m, i) => {
      const key = m.slice(0, 7), p = par.find((x) => x.day === ends[i]), d = out.find((x) => x.month === key);
      return { month: key, disbursed: d?.amount ?? 0, loans: d?.n ?? 0, collected: back.find((x) => x.month === key)?.amount ?? 0, outstanding: p?.outstanding ?? 0, repaymentRate: pct(fell.find((x) => x.month === key)?.paid ?? 0, fell.find((x) => x.month === key)?.due ?? 0), par30: pct(p?.par30 ?? 0, p?.outstanding ?? 0) ?? 0, par90: pct(p?.par90 ?? 0, p?.outstanding ?? 0) ?? 0 };
    });
  }

  @Get('dashboard')
  async dashboard(@CurrentUser() me: Me, @Query() q: RangeQuery) {
    const t = today(), s: Scope = { branch: branchScope(me, q.branchId) };
    const [now] = await rows<any>(this.db, sql`select count(*)::int as loans, coalesce(sum(outstanding),0)::float8 as outstanding, coalesce(sum(outstanding) filter (where days_overdue > 30),0)::float8 as par30, count(*) filter (where days_overdue > 0)::int as "overdueLoans" from (${position([t], s)}) x`);
    const [people] = await rows<any>(this.db, sql`select count(*)::int as clients, count(b.client_id)::int as borrowers from clients c
      left join (select l.client_id from loans l where l.status = 'active' and l.client_id is not null union select a.client_id from loan_allocations a join loans l on l.id = a.loan_id where l.status = 'active') b on b.client_id = c.id
      where c.status = 'active' ${s.branch ? sql`and c.branch_id = ${s.branch}` : sql``}`);
    const [due] = await rows<any>(this.db, sql`select coalesce(sum(i.principal + i.interest - i.principal_paid - i.interest_paid) filter (where i.due_on = ${t}),0)::float8 as "dueToday", coalesce(sum(i.principal + i.interest - i.principal_paid - i.interest_paid) filter (where i.due_on < ${t}),0)::float8 as overdue from installments i join loans l on l.id = i.loan_id where l.status = 'active' and i.due_on <= ${t} ${scoped(s)}`);
    const [got] = await rows<any>(this.db, sql`select coalesce(sum(r.amount),0)::float8 as amount, count(*)::int as n from repayments r where r.paid_on = ${t} and r.reversed_at is null ${scoped(s, 'r')}`);
    const [rate] = await rows<any>(this.db, repaymentRate(addDays(t, -30), addDays(t, -1), s));
    const waiting = await rows<any>(this.db, sql`select l.id, l.number, l.status, l.principal::float8 as principal, l.applied_on::text as "appliedOn", coalesce(c.first_name || ' ' || c.last_name, g.name) as borrower from loans l left join clients c on c.id = l.client_id left join groups g on g.id = l.group_id where l.status in ('pending','approved') ${scoped(s)} order by l.id limit 8`);
    const [{ writeOffs }] = await rows<any>(this.db, sql`select count(*)::int as "writeOffs" from write_offs w join loans l on l.id = w.loan_id where w.status = 'pending' ${scoped(s)}`);
    const meetings = await rows<any>(this.db, sql`select m.id, c.name as "centreName", c.venue, m.held_on::text as "heldOn", m.start_time as "startTime", m.status,
      (select coalesce(sum(i.principal + i.interest - i.principal_paid - i.interest_paid),0)::float8 from installments i join loans l on l.id = i.loan_id where l.centre_id = c.id and l.status = 'active' and i.due_on <= m.held_on) as due
      from meetings m join centres c on c.id = m.centre_id where m.status <> 'cancelled' and (m.held_on = ${t} or (m.held_on < ${t} and m.status = 'scheduled')) ${s.branch ? sql`and c.branch_id = ${s.branch}` : sql``} order by m.held_on, m.start_time limit 12`);
    return { today: t, activeLoans: now.loans, outstanding: now.outstanding, par30: pct(now.par30, now.outstanding), overdueLoans: now.overdueLoans, ...people, ...due, collectedToday: got.amount, receiptsToday: got.n, repaymentRate: pct(rate.paid, rate.due), waiting, pendingWriteOffs: writeOffs, meetings, months: await this.months(s), ...(now.loans ? {} : { setup: await this.setup(s) }) };
  }
  /** What still has to be entered before the first loan, shown on an empty system. */
  private async setup(s: Scope) {
    const b = s.branch ? sql`where branch_id = ${s.branch}` : sql``;
    const [x] = await rows<any>(this.db, sql`select (select count(*)::int from branches) as branches, (select count(*)::int from centres ${b}) as centres, (select count(*)::int from clients ${b}) as clients, (select count(*)::int from loan_products where is_active) as products, (select count(*)::int from loans ${b}) as loans`);
    return x;
  }

  @Get('reports/performance') @Can('reports.read')
  async performance(@CurrentUser() me: Me, @Query() q: RangeQuery) {
    const t = today(), to = q.to ?? t, from = q.from ?? addMonths(monthStart(t), -5), s: Scope = { branch: branchScope(me, q.branchId), centre: q.centreId };
    const [d] = await rows<any>(this.db, sql`select count(*)::int as loans, coalesce(sum(l.principal),0)::float8 as disbursed, coalesce(avg(l.principal),0)::float8 as average from loans l where l.disbursed_on between ${from} and ${to} ${scoped(s)}`);
    const [c] = await rows<any>(this.db, sql`select coalesce(sum(r.amount),0)::float8 as collected, coalesce(sum(r.interest) filter (where not r.is_recovery),0)::float8 as interest, coalesce(sum(r.fees),0)::float8 as fees, coalesce(sum(r.amount) filter (where r.is_recovery),0)::float8 as recovered, count(*)::int as receipts from repayments r where r.reversed_at is null and r.paid_on between ${from} and ${to} ${scoped(s, 'r')}`);
    const [st] = await rows<any>(this.db, sql`select count(*) filter (where l.status = 'active')::int as active, count(*) filter (where l.status = 'closed' and l.closed_on between ${from} and ${to})::int as closed, count(*) filter (where l.status = 'written_off' and l.closed_on between ${from} and ${to})::int as "writtenOff" from loans l where true ${scoped(s)}`);
    const [r] = await rows<any>(this.db, repaymentRate(from, to < t ? to : addDays(t, -1), s));
    const by = (key: 'centre_id' | 'officer_id') => {
      const k = sql.raw(key);
      return sql`with pos as (${position([t], s)}), p as (select ${k} as k, count(*)::int as active, sum(outstanding)::float8 as outstanding, coalesce(sum(outstanding) filter (where days_overdue > 30),0)::float8 as par from pos group by 1),
        d as (select l.${k} as k, sum(l.principal)::float8 as disbursed from loans l where l.disbursed_on between ${from} and ${to} ${scoped(s)} group by 1),
        i as (select l.${k} as k, sum(i.principal + i.interest)::float8 as due, sum(i.principal_paid + i.interest_paid)::float8 as paid from installments i join loans l on l.id = i.loan_id where i.due_on between ${from} and ${to < t ? to : addDays(t, -1)} ${scoped(s)} group by 1)`;
    };
    const cols = sql`coalesce(p.active,0) as "activeLoans", coalesce(p.outstanding,0) as outstanding, coalesce(d.disbursed,0) as disbursed, case when i.due > 0 then i.paid / i.due * 100 end as "repaymentRate", case when p.outstanding > 0 then p.par / p.outstanding * 100 else 0 end as par30`;
    const centres = await rows<any>(this.db, sql`${by('centre_id')} select x.id, x.code, x.name, ${cols} from centres x left join p on p.k = x.id left join d on d.k = x.id left join i on i.k = x.id where (p.k is not null or d.k is not null) order by disbursed desc, x.name`);
    const officers = await rows<any>(this.db, sql`${by('officer_id')} select x.id, x.first_name || ' ' || x.last_name as name, ${cols} from users x left join p on p.k = x.id left join d on d.k = x.id left join i on i.k = x.id where (p.k is not null or d.k is not null) order by disbursed desc, name`);
    return { from, to, ...d, ...c, ...st, repaymentRate: pct(r.paid, r.due), months: await this.months(s), centres, officers };
  }

  @Get('reports/par') @Can('reports.read')
  async par(@CurrentUser() me: Me, @Query() q: RangeQuery) {
    const s: Scope = { branch: branchScope(me, q.branchId), centre: q.centreId };
    const b = await rows<any>(this.db, sql`select case when days_overdue = 0 then 'current' when days_overdue <= 7 then 'd1_7' when days_overdue <= 30 then 'd8_30' when days_overdue <= 60 then 'd31_60' when days_overdue <= 90 then 'd61_90' else 'd90_plus' end as bucket, count(*)::int as loans, sum(outstanding)::float8 as amount from (${position([today()], s)}) x group by 1`);
    const total = b.reduce((n, x) => n + x.amount, 0);
    const buckets = ['current', 'd1_7', 'd8_30', 'd31_60', 'd61_90', 'd90_plus'].map((k) => { const f = b.find((x) => x.bucket === k); return { bucket: k, loans: f?.loans ?? 0, amount: f?.amount ?? 0, share: pct(f?.amount ?? 0, total) ?? 0 }; });
    const over = (...k: string[]) => pct(buckets.filter((x) => k.includes(x.bucket)).reduce((n, x) => n + x.amount, 0), total) ?? 0;
    const [moved] = await rows<any>(this.db, sql`select count(*)::int as loans, coalesce(sum(l.principal - l.principal_paid),0)::float8 as amount from loans l where l.status = 'active' and l.rescheduled_on is not null ${scoped(s)}`);
    return { rescheduled: { ...moved, share: pct(moved.amount, total) ?? 0 }, total, buckets, par1: over('d1_7', 'd8_30', 'd31_60', 'd61_90', 'd90_plus'), par7: over('d8_30', 'd31_60', 'd61_90', 'd90_plus'), par30: over('d31_60', 'd61_90', 'd90_plus'), par60: over('d61_90', 'd90_plus'), par90: over('d90_plus'), months: await this.months(s) };
  }

  /** Loans sorted by how worrying they are, with the worst ones named. Bands follow days late: under 7, 7 to 29, 30 to 89, 90 and over. */
  @Get('reports/risk') @Can('reports.read')
  async risk(@CurrentUser() me: Me, @Query() q: RangeQuery) {
    const t = today(), s: Scope = { branch: branchScope(me, q.branchId), centre: q.centreId };
    const found = await rows<any>(this.db, sql`select ${riskBand(sql`days_overdue`)} as band, count(*)::int as loans, sum(outstanding)::float8 as amount from (${position([t], s)}) x group by 1`), total = found.reduce((n, x) => n + x.amount, 0);
    const worst = (await this.arrears(me, { ...q, minDays: 30 })).items.sort((a, b) => b.outstandingPrincipal - a.outstandingPrincipal).slice(0, 20);
    return { total, bands: ['low', 'medium', 'high', 'critical'].map((band) => { const f = found.find((x) => x.band === band); return { band, loans: f?.loans ?? 0, amount: f?.amount ?? 0, share: pct(f?.amount ?? 0, total) ?? 0 }; }), worst };
  }

  /** One officer's own numbers. */
  @Get('reports/mine')
  async mine(@CurrentUser() me: Me) {
    const t = today(), month = monthStart(t);
    const [x] = await rows<any>(this.db, sql`select count(*)::int as loans, coalesce(sum(l.principal - l.principal_paid),0)::float8 as outstanding, count(distinct coalesce(l.client_id, -l.group_id))::int as borrowers,
      count(*) filter (where exists (select 1 from installments i where i.loan_id = l.id and i.due_on < ${t} and i.principal_paid + i.interest_paid < i.principal + i.interest))::int as late from loans l where l.status = 'active' and l.officer_id = ${me.id}`);
    const [y] = await rows<any>(this.db, sql`select (select count(*)::int from centres where officer_id = ${me.id} and is_active) as centres, (select count(*)::int from clients where created_by = ${me.id} and created_at >= ${month}::date) as "newClients",
      (select coalesce(sum(amount),0)::float8 from repayments where received_by = ${me.id} and reversed_at is null and paid_on >= ${month}) as collected, (select coalesce(sum(principal),0)::float8 from loans where officer_id = ${me.id} and disbursed_on >= ${month}) as disbursed`);
    return { ...x, ...y };
  }

  /** Every loan with a missed installment. Overdue is the installments missed, not the whole balance. */
  @Get('reports/arrears') @Can('reports.read', 'repayments.create')
  async arrears(@CurrentUser() me: Me, @Query() q: ArrearsQuery) {
    const t = today(), s: Scope = { branch: branchScope(me, q.branchId), centre: q.centreId };
    const items = await rows<any>(this.db, sql`select l.id, l.number, coalesce(c.first_name || ' ' || c.last_name, g.name) as borrower, c.phone, ce.name as "centreName", o.first_name || ' ' || o.last_name as "officerName",
      (l.principal + l.total_interest - l.principal_paid - l.interest_paid)::float8 as outstanding, (l.principal - l.principal_paid)::float8 as "outstandingPrincipal", sum(i.principal + i.interest - i.principal_paid - i.interest_paid)::float8 as overdue, count(*)::int as missed, (${t}::date - min(i.due_on))::int as "daysOverdue", ${riskBand(sql`(${t}::date - min(i.due_on))`)} as risk,
      (select max(r.paid_on)::text from repayments r where r.loan_id = l.id and r.reversed_at is null) as "lastPaidOn"
      from loans l join installments i on i.loan_id = l.id and i.due_on < ${t} and i.principal_paid + i.interest_paid < i.principal + i.interest left join clients c on c.id = l.client_id left join groups g on g.id = l.group_id left join centres ce on ce.id = l.centre_id left join users o on o.id = l.officer_id
      where l.status = 'active' ${scoped(s)} group by l.id, c.id, g.id, ce.id, o.id having ${t}::date - min(i.due_on) >= ${q.minDays} order by "daysOverdue" desc, overdue desc limit 1000`);
    const [all] = await rows<any>(this.db, sql`select coalesce(sum(outstanding),0)::float8 as total, coalesce(sum(outstanding) filter (where days_overdue > 30),0)::float8 as par from (${position([t], s)}) x`);
    return { items, par30: pct(all.par, all.total), loans: items.length, overdue: items.reduce((n, x) => n + x.overdue, 0), outstanding: items.reduce((n, x) => n + x.outstanding, 0), averageDays: items.length ? Math.round(items.reduce((n, x) => n + x.daysOverdue, 0) / items.length) : 0 };
  }

  @Get('reports/collections') @Can('reports.read', 'repayments.create')
  async collections(@CurrentUser() me: Me, @Query() q: RangeQuery) {
    const to = q.to ?? today(), from = q.from ?? addDays(to, -29), s: Scope = { branch: branchScope(me, q.branchId), centre: q.centreId };
    const w = sql`r.reversed_at is null and r.paid_on between ${from} and ${to} ${scoped(s, 'r')}`;
    const [sum] = await rows<any>(this.db, sql`select coalesce(sum(r.amount),0)::float8 as amount, coalesce(sum(r.principal),0)::float8 as principal, coalesce(sum(r.interest),0)::float8 as interest, count(*)::int as receipts, count(*) filter (where r.days_late = 0)::int as "onTime", avg(r.days_late)::float8 as "averageLate" from repayments r where ${w}`);
    const daily = await rows<any>(this.db, sql`select d::date::text as day, coalesce(sum(r.amount),0)::float8 as amount, count(r.id)::int as receipts from generate_series(${from}::date, ${to}::date, '1 day') d left join repayments r on r.paid_on = d::date and ${w} group by d order by d`);
    const byMethod = await rows<any>(this.db, sql`select r.method, sum(r.amount)::float8 as amount, count(*)::int as receipts from repayments r where ${w} group by 1 order by 2 desc`);
    const byCentre = await rows<any>(this.db, sql`select c.id, coalesce(c.name, '-') as name, sum(r.amount)::float8 as amount, count(*)::int as receipts, count(*) filter (where r.days_late = 0)::int as "onTime", avg(r.days_late)::float8 as "averageLate" from repayments r left join centres c on c.id = r.centre_id where ${w} group by c.id order by 3 desc`);
    const byOfficer = await rows<any>(this.db, sql`select u.id, u.first_name || ' ' || u.last_name as name, sum(r.amount)::float8 as amount, count(*)::int as receipts from repayments r join users u on u.id = r.received_by where ${w} group by u.id order by 3 desc`);
    return { from, to, ...sum, daily, byMethod, byCentre, byOfficer };
  }
}
