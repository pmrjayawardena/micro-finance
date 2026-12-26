import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { and, asc, count, desc, eq, sql } from 'drizzle-orm';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { audit } from '../common/audit';
import { assertBranch, branchScope, Can, CurrentUser, type Me } from '../common/auth';
import { IdPipe, pageShape, RangeQuery, ReasonDto, zDate, zId, zMethod, zMoneyPos, zOpt, zTime } from '../common/dto';
import { AppError, isUniqueViolation, notFound } from '../common/errors';
import { DB, type Db, rows, type Tx } from '../db/client';
import { attendance, centres, clients, loans, meetings, repayments, users } from '../db/schema';
import { addDays, today } from '../domain/dates';
import { distanceMetres, MEETING_RADIUS_METRES } from '../domain/geo';
import { LoansService } from './loans';
import { checkOfficer } from './people';

const plan = { heldOn: zDate, startTime: zTime, endTime: zTime.nullish(), officerId: zId.nullish(), venue: zOpt(200), notes: zOpt(1000) };
const endsAfter = (m: { startTime: string; endTime?: string | null }) => !m.endTime || m.endTime > m.startTime;
const endRule = { path: ['endTime'], message: 'INVALID_TIME' };
class MeetingDto extends createZodDto(z.object({ centreId: zId, ...plan }).refine(endsAfter, endRule)) {}
class EditMeetingDto extends createZodDto(z.object(plan).refine(endsAfter, endRule)) {}
const marks = z.array(z.object({ clientId: zId, status: z.enum(['present', 'late', 'absent']), arrivedAt: zTime.nullish(), note: zOpt(200) })).max(500);
class CorrectDto extends createZodDto(z.object({ attendance: marks, notes: zOpt(1000), issues: zOpt(1000) })) {}
class ReportQuery extends createZodDto(RangeQuery.schema.safeExtend({ every: z.enum(['week', 'month', 'quarter']).default('month'), below: z.coerce.number().int().min(1).max(100).default(70) })) {}
class MeetingQuery extends createZodDto(z.object({ ...pageShape, centreId: zId.optional(), status: z.enum(['scheduled', 'completed', 'cancelled']).optional(), from: zDate.optional(), to: zDate.optional() })) {}
class CompleteDto extends createZodDto(z.object({
  endTime: zTime.nullish(), notes: zOpt(1000), issues: zOpt(1000),
  gps: z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), accuracy: z.number().min(0) }).nullish(),
  attendance: marks,
  collections: z.array(z.object({ loanId: zId, amount: zMoneyPos, method: zMethod.default('cash') })).max(500).default([]),
})) {}

/** The later half of the meetings against the earlier half, per meeting. Within 5% either way counts as steady. */
function directions(newestFirst: { expected: number; absent: number; collected: number }[]) {
  const half = Math.floor(newestFirst.length / 2), later = newestFirst.slice(0, half), earlier = newestFirst.slice(newestFirst.length - half);
  const money = (l: typeof later) => l.reduce((s, m) => s + m.collected, 0) / (l.length || 1), came = (l: typeof later) => { const e = l.reduce((s, m) => s + m.expected, 0); return e ? (e - l.reduce((s, m) => s + m.absent, 0)) / e : 0; };
  const change = (now: number, before: number) => { if (!half || !before) return null; const pct = ((now - before) / before) * 100; return { pct, way: pct > 5 ? 'up' : pct < -5 ? 'down' : 'steady' }; };
  return { collectedTrend: change(money(later), money(earlier)), attendanceTrend: change(came(later), came(earlier)) };
}

@ApiTags('meetings')
@Controller('meetings')
export class MeetingsController {
  constructor(@Inject(DB) private db: Db, private loansService: LoansService) {}

  private async load(tx: Tx, me: Me, id: number, lock = false) {
    const q = tx.select({ m: meetings, centre: centres }).from(meetings).innerJoin(centres, eq(centres.id, meetings.centreId)).where(eq(meetings.id, id));
    const [r] = await (lock ? q.for('update', { of: meetings }) : q);
    if (!r) throw notFound();
    assertBranch(me, r.centre.branchId);
    return r;
  }

  @Get()
  async list(@CurrentUser() me: Me, @Query() q: MeetingQuery) {
    const scope = branchScope(me, q.branchId);
    const where = and(scope ? eq(centres.branchId, scope) : undefined, q.centreId ? eq(meetings.centreId, q.centreId) : undefined, q.status ? eq(meetings.status, q.status) : undefined,
      q.from ? sql`${meetings.heldOn} >= ${q.from}` : undefined, q.to ? sql`${meetings.heldOn} <= ${q.to}` : undefined);
    const items = await this.db.select({
      id: meetings.id, code: meetings.code, centreId: meetings.centreId, centreName: centres.name, heldOn: meetings.heldOn, startTime: meetings.startTime, status: meetings.status, venue: sql<string | null>`coalesce(${meetings.venue}, ${centres.venue})`, officerName: sql<string | null>`(select u.first_name || ' ' || u.last_name from users u where u.id = coalesce(${meetings.conductedBy}, ${meetings.officerId}, ${centres.officerId}))`, distanceMetres: meetings.distanceMetres,
      attended: sql<number>`(select count(*)::int from ${attendance} where ${attendance.meetingId} = ${meetings.id} and ${attendance.status} <> 'absent')`,
      expected: sql<number>`(select count(*)::int from ${attendance} where ${attendance.meetingId} = ${meetings.id})`,
      collected: sql<number>`(select coalesce(sum(${repayments.amount}),0)::float8 from ${repayments} where ${repayments.meetingId} = ${meetings.id} and ${repayments.reversedAt} is null)`,
    }).from(meetings).innerJoin(centres, eq(centres.id, meetings.centreId)).where(where).orderBy(q.status === 'scheduled' ? asc(meetings.heldOn) : desc(meetings.heldOn), asc(meetings.startTime)).limit(q.pageSize).offset((q.page - 1) * q.pageSize);
    const by = (s: string) => sql<number>`count(*) filter (where ${meetings.status} = ${s})::int`;
    const [{ total, ...summary }] = await this.db.select({ total: count(), scheduled: by('scheduled'), completed: by('completed'), cancelled: by('cancelled'), collected: sql<number>`coalesce(sum((select sum(r.amount) from repayments r where r.meeting_id = ${meetings.id} and r.reversed_at is null)),0)::float8` }).from(meetings).innerJoin(centres, eq(centres.id, meetings.centreId)).where(where);
    return { items, summary, total, page: q.page, pageSize: q.pageSize };
  }

  @Get('report') @Can('reports.read')
  async report(@CurrentUser() me: Me, @Query() q: ReportQuery) {
    const scope = branchScope(me, q.branchId), to = q.to ?? today(), from = q.from ?? addDays(to, -90);
    const where = sql`${scope ? sql`and c.branch_id = ${scope}` : sql``} ${q.centreId ? sql`and c.id = ${q.centreId}` : sql``}`, filter = sql`m.status = 'completed' and m.held_on between ${from} and ${to} ${where}`;
    const byMeeting = await rows<any>(this.db, sql`select m.id, m.held_on::text as "heldOn", c.id as "centreId", c.name as "centreName", m.issues, to_char(date_trunc(${q.every}, m.held_on), 'YYYY-MM-DD') as period, count(a.client_id)::int as expected, count(a.client_id) filter (where a.status = 'present')::int as present, count(a.client_id) filter (where a.status = 'late')::int as late, count(a.client_id) filter (where a.status = 'absent')::int as absent,
      (select coalesce(sum(r.amount),0)::float8 from repayments r where r.meeting_id = m.id and r.reversed_at is null) as collected, m.distance_metres as "distanceMetres"
      from meetings m join centres c on c.id = m.centre_id left join attendance a on a.meeting_id = m.id where ${filter} group by m.id, c.id order by m.held_on desc, m.id desc`);
    const planned = await rows<any>(this.db, sql`select c.id, c.name, count(*) filter (where m.status = 'scheduled' and m.held_on <= ${to})::int as scheduled, count(*) filter (where m.status = 'cancelled' and m.held_on <= ${to})::int as cancelled, count(*) filter (where m.status = 'scheduled' and m.held_on >= ${today()})::int as upcoming from meetings m join centres c on c.id = m.centre_id where m.held_on >= ${from} ${where} group by c.id order by c.name`);
    const members = await rows<any>(this.db, sql`select cl.id, cl.code, cl.first_name || ' ' || cl.last_name as name, c.name as "centreName", count(*)::int as meetings, count(*) filter (where a.status <> 'absent')::int as attended,
      (select coalesce(sum(r.amount),0)::float8 from repayments r join loans l on l.id = r.loan_id where l.client_id = cl.id and r.meeting_id is not null and r.reversed_at is null and r.paid_on between ${from} and ${to}) as collected
      from attendance a join meetings m on m.id = a.meeting_id join centres c on c.id = m.centre_id join clients cl on cl.id = a.client_id where ${filter} group by cl.id, c.id`);
    const total = (list: any[]) => { const s = (k: string) => list.reduce((n, m) => n + m[k], 0), expected = s('expected'), absent = s('absent'); return { meetings: list.length, collected: s('collected'), present: s('present'), late: s('late'), absent, attendanceRate: expected ? ((expected - absent) / expected) * 100 : null }; };
    const all = total(byMeeting), came = all.present + all.late;
    return {
      from, to, ...all, averagePerMember: came ? Math.round(all.collected / came) : null, upcoming: planned.reduce((n, c) => n + c.upcoming, 0), scheduled: planned.reduce((n, c) => n + c.scheduled, 0), cancelled: planned.reduce((n, c) => n + c.cancelled, 0),
      byMeeting: byMeeting.slice(0, 500), ...directions(byMeeting),
      periods: [...new Set(byMeeting.map((m) => m.period as string))].sort().map((period) => ({ period, ...total(byMeeting.filter((m) => m.period === period)) })),
      centres: planned.map((c) => ({ ...c, ...total(byMeeting.filter((m) => m.centreId === c.id)) })),
      issues: byMeeting.filter((m) => m.issues).slice(0, 50).map((m) => ({ id: m.id, heldOn: m.heldOn, centreName: m.centreName, issues: m.issues })),
      oftenAbsent: members.map((m) => ({ ...m, rate: (m.attended / m.meetings) * 100 })).filter((m) => m.rate < q.below).sort((a, b) => a.rate - b.rate).slice(0, 20),
      topPayers: members.filter((m) => m.collected > 0).sort((a, b) => b.collected - a.collected).slice(0, 10),
    };
  }

  /** A meeting with its collection sheet: every member, and every open loan with what is due that day. */
  @Get(':id')
  async one(@CurrentUser() me: Me, @Param('id', IdPipe) id: number) {
    const { m, centre } = await this.load(this.db, me, id);
    const nameOf = async (id: number | null) => (id ? (await this.db.select({ name: sql<string>`${users.firstName} || ' ' || ${users.lastName}` }).from(users).where(eq(users.id, id)))[0]?.name ?? null : null);
    const [conductedByName, officerName, backupOfficerName] = [await nameOf(m.conductedBy), await nameOf(m.officerId ?? centre.officerId), await nameOf(centre.backupOfficerId)];
    const recorded = await this.db.select({ id: clients.id, code: clients.code, name: sql<string>`${clients.firstName} || ' ' || ${clients.lastName}`, status: attendance.status, arrivedAt: attendance.arrivedAt, note: attendance.note }).from(attendance).innerJoin(clients, eq(clients.id, attendance.clientId)).where(eq(attendance.meetingId, id)).orderBy(asc(clients.firstName));
    const collections = await this.db.select({ id: repayments.id, receiptNo: repayments.receiptNo, amount: repayments.amount, loanId: loans.id, loanNumber: loans.number, clientId: loans.clientId, reversedOn: repayments.reversedOn }).from(repayments).innerJoin(loans, eq(loans.id, repayments.loanId)).where(eq(repayments.meetingId, id));
    const sheet = m.status !== 'scheduled' ? null : {
      members: await rows<any>(this.db, sql`select c.id, c.code, c.first_name || ' ' || c.last_name as name, g.name as "groupName" from clients c left join group_members gm on gm.client_id = c.id left join groups g on g.id = gm.group_id where c.centre_id = ${centre.id} and (c.status = 'active' or exists (select 1 from loans x where x.client_id = c.id and x.status = 'active')) order by g.name nulls last, c.first_name`),
      loans: await rows<any>(this.db, sql`select l.id, l.number, l.type, l.client_id as "clientId", g.name as "groupName", (l.principal + l.total_interest - l.principal_paid - l.interest_paid + l.fees_charged - l.fees_paid)::float8 as outstanding, (l.fees_charged - l.fees_paid)::float8 as fees,
        (coalesce(sum(i.principal + i.interest - i.principal_paid - i.interest_paid) filter (where i.due_on <= ${m.heldOn}),0) + l.fees_charged - l.fees_paid)::float8 as due,
        coalesce(sum(i.principal + i.interest - i.principal_paid - i.interest_paid) filter (where i.due_on < ${m.heldOn}),0)::float8 as overdue
        from loans l left join groups g on g.id = l.group_id join installments i on i.loan_id = l.id where l.centre_id = ${centre.id} and l.status = 'active' group by l.id, g.name order by l.number`),
    };
    return { ...m, centreName: centre.name, centreCode: centre.code, venue: m.venue ?? centre.venue, plannedVenue: m.venue, officerName, backupOfficerName, meetingMinutes: centre.meetingMinutes, centreHasLocation: centre.latitude !== null && centre.longitude !== null, radiusMetres: MEETING_RADIUS_METRES, conductedByName, attendance: recorded, collections, sheet };
  }

  private async unique<T>(work: () => Promise<T>) {
    try { return await work(); } catch (e) { if (isUniqueViolation(e, 'meetings_centre_day_uq')) throw new AppError('MEETING_EXISTS', 409); throw e; }
  }

  @Post() @Can('meetings.write')
  async create(@CurrentUser() me: Me, @Body() dto: MeetingDto) {
    return this.unique(() => this.db.transaction(async (tx) => {
      const [c] = await tx.select().from(centres).where(eq(centres.id, dto.centreId));
      if (!c) throw notFound();
      assertBranch(me, c.branchId);
      if (!c.isActive) throw new AppError('CENTRE_INACTIVE');
      await checkOfficer(tx, dto.officerId, c.branchId);
      const [m] = await tx.insert(meetings).values({ ...dto, code: sql`'MT-' || lpad(nextval('meeting_code_seq')::text, 6, '0')` }).returning();
      await audit(tx, me, 'create', 'meeting', m.id, dto);
      return m;
    }));
  }

  @Put(':id') @Can('meetings.write')
  async update(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() dto: EditMeetingDto) {
    return this.unique(() => this.db.transaction(async (tx) => {
      const { m, centre } = await this.load(tx, me, id, true);
      if (m.status !== 'scheduled') throw new AppError('MEETING_LOCKED');
      await checkOfficer(tx, dto.officerId, centre.branchId);
      await tx.update(meetings).set(dto).where(eq(meetings.id, id));
      await audit(tx, me, 'update', 'meeting', id, dto);
      return { id };
    }));
  }

  @Post(':id/cancel') @HttpCode(200) @Can('meetings.write')
  async cancel(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() dto: ReasonDto) {
    return this.db.transaction(async (tx) => {
      const { m } = await this.load(tx, me, id, true);
      if (m.status !== 'scheduled') throw new AppError('MEETING_LOCKED');
      await tx.update(meetings).set({ status: 'cancelled', notes: dto.reason }).where(eq(meetings.id, id));
      await audit(tx, me, 'cancel', 'meeting', id, dto);
      return { id };
    });
  }

  /** Puts right who came, the notes and the problems of a finished meeting. Money is only ever corrected by reversing its receipt. */
  @Put(':id/attendance') @Can('meetings.write')
  async correct(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() dto: CorrectDto) {
    return this.db.transaction(async (tx) => {
      const { m } = await this.load(tx, me, id, true);
      if (m.status !== 'completed') throw new AppError('MEETING_LOCKED');
      const before = await tx.select().from(attendance).where(eq(attendance.meetingId, id)), known = new Map(before.map((a) => [a.clientId, a]));
      if (dto.attendance.some((a) => !known.has(a.clientId))) throw new AppError('ATTENDEE_NOT_MEMBER');
      const changed: Record<string, string>[] = [];
      for (const { clientId, ...a } of dto.attendance) {
        const old = known.get(clientId)!;
        if (old.status !== a.status) changed.push({ client: String(clientId), from: old.status, to: a.status });
        await tx.update(attendance).set({ ...a, arrivedAt: a.status === 'absent' ? null : a.arrivedAt ?? null }).where(and(eq(attendance.meetingId, id), eq(attendance.clientId, clientId)));
      }
      await tx.update(meetings).set({ notes: dto.notes, issues: dto.issues }).where(eq(meetings.id, id));
      await audit(tx, me, 'correct', 'meeting', id, { changed, notes: dto.notes !== m.notes, issues: dto.issues !== m.issues });
      return { id };
    });
  }

  /** Saves attendance and posts every collection as a real repayment, in one transaction: either all of it is recorded or none. */
  @Post(':id/complete') @HttpCode(200) @Can('meetings.write')
  async complete(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() dto: CompleteDto) {
    return this.db.transaction(async (tx) => {
      const { m, centre } = await this.load(tx, me, id, true);
      if (m.status !== 'scheduled') throw new AppError('MEETING_LOCKED');
      if (m.heldOn > today()) throw new AppError('MEETING_IN_FUTURE');
      const members = new Set((await tx.select({ id: clients.id }).from(clients).where(eq(clients.centreId, centre.id))).map((c) => c.id));
      if (dto.attendance.some((a) => !members.has(a.clientId)) || new Set(dto.attendance.map((a) => a.clientId)).size !== dto.attendance.length) throw new AppError('ATTENDEE_NOT_MEMBER');
      if (new Set(dto.collections.map((c) => c.loanId)).size !== dto.collections.length) throw new AppError('BAD_REQUEST');
      if (dto.attendance.length) await tx.insert(attendance).values(dto.attendance.map((a) => ({ ...a, arrivedAt: a.status === 'absent' ? null : a.arrivedAt ?? null, meetingId: id })));
      let total = 0;
      for (const c of [...dto.collections].sort((a, b) => a.loanId - b.loanId)) {
        const [l] = await tx.select({ centreId: loans.centreId }).from(loans).where(eq(loans.id, c.loanId));
        if (l?.centreId !== centre.id) throw new AppError('LOAN_NOT_IN_CENTRE');
        await this.loansService.repayIn(tx, me, { ...c, paidOn: m.heldOn, reference: m.code, notes: null, idempotencyKey: `meeting-${id}-${c.loanId}`, meetingId: id });
        total += c.amount;
      }
      const gps = dto.gps;
      const distance = gps && centre.latitude !== null && centre.longitude !== null ? distanceMetres({ lat: gps.latitude, lng: gps.longitude }, { lat: centre.latitude, lng: centre.longitude }) : null;
      await tx.update(meetings).set({ status: 'completed', conductedBy: me.id, endTime: dto.endTime ?? m.endTime, notes: dto.notes ?? m.notes, issues: dto.issues, latitude: gps?.latitude, longitude: gps?.longitude, accuracy: gps?.accuracy, distanceMetres: distance }).where(eq(meetings.id, id));
      await audit(tx, me, 'complete', 'meeting', id, { collected: total, distance });
      return { id, collected: total, distanceMetres: distance };
    });
  }
}
