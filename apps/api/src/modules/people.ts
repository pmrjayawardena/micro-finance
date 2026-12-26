import { Body, Controller, Delete, Get, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { and, asc, count, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { audit } from '../common/audit';
import { assertBranch, branchScope, Can, CurrentUser, type Me } from '../common/auth';
import { IdPipe, like, optDate, pageShape, PageQuery, zFrequency, zDate, zId, zMoney, zOpt, zOptEmail, zPhone, zText, zTime } from '../common/dto';
import { AppError, isUniqueViolation, notFound } from '../common/errors';
import { DB, type Db, rows, type Tx } from '../db/client';
import { branches, centres, centreSnapshots, clients, groupMembers, groups, loanAllocations, loans, repayments, users } from '../db/schema';
import { addDays, today } from '../domain/dates';
import { DISTRICTS } from '../domain/locations';
import { parseNic } from '../domain/nic';

const fullName = sql<string>`${clients.firstName} || ' ' || ${clients.lastName}`;
const officerName = sql<string | null>`${users.firstName} || ' ' || ${users.lastName}`;
export const OPEN_LOAN = ['pending', 'approved', 'active'] as const;

// ---------------------------------------------------------------- centres
const zWeekday = z.enum(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']);
class CentreDto extends createZodDto(z.object({
  code: zText(30).transform((v) => v.toUpperCase()), name: zText(120), branchId: zId, officerId: zId.nullish(),
  meetingFrequency: zFrequency.default('weekly'), meetingDay: zWeekday,
  backupOfficerId: zId.nullish(), description: zOpt(500), meetingMinutes: z.number().int().min(10).max(480).default(60), suspended: z.boolean().default(false),
  meetingTime: zTime, venue: zOpt(200), latitude: z.number().min(-90).max(90).nullish(), longitude: z.number().min(-180).max(180).nullish(), isActive: z.boolean().default(true),
})) {}
/** One person or several at once. */
class MemberDto extends createZodDto(z.object({ clientId: zId.optional(), clientIds: z.array(zId).min(1).max(200).optional() }).refine((m) => Boolean(m.clientId) !== Boolean(m.clientIds), { path: ['clientId'], message: 'REQUIRED' })) {}
const memberIds = (m: MemberDto) => [...new Set(m.clientIds ?? [m.clientId!])].sort((a, b) => a - b);
const backup = alias(users, 'backup');
const recently = () => addDays(today(), -29);

/** An officer can only be put in charge of work in their own branch. */
export async function checkOfficer(tx: Tx, officerId: number | null | undefined, branchId: number) {
  if (!officerId) return;
  const [o] = await tx.select({ branchId: users.branchId }).from(users).where(and(eq(users.id, officerId), eq(users.isActive, true)));
  if (!o || (o.branchId && o.branchId !== branchId)) throw new AppError('OFFICER_WRONG_BRANCH');
}

@ApiTags('centres')
@Controller('centres')
export class CentresController {
  constructor(@Inject(DB) private db: Db) {}

  private select() {
    return this.db.select({
      id: centres.id, code: centres.code, name: centres.name, branchId: centres.branchId, branchName: branches.name, officerId: centres.officerId, officerName, backupOfficerId: centres.backupOfficerId, backupOfficerName: sql<string | null>`${backup.firstName} || ' ' || ${backup.lastName}`, description: centres.description, meetingMinutes: centres.meetingMinutes, suspended: centres.suspended,
      meetingFrequency: centres.meetingFrequency, meetingDay: centres.meetingDay, meetingTime: centres.meetingTime, venue: centres.venue, latitude: centres.latitude, longitude: centres.longitude, isActive: centres.isActive,
      members: sql<number>`(select count(*)::int from ${clients} where ${clients.centreId} = ${centres.id})`,
      activeLoans: sql<number>`(select count(*)::int from ${loans} where ${loans.centreId} = ${centres.id} and ${loans.status} = 'active')`,
      outstanding: sql<number>`(select coalesce(sum(${loans.principal} - ${loans.principalPaid}),0)::float8 from ${loans} where ${loans.centreId} = ${centres.id} and ${loans.status} = 'active')`,
      collected: sql<number>`(select coalesce(sum(r.amount),0)::float8 from repayments r where r.centre_id = ${centres.id} and r.reversed_at is null and r.paid_on >= ${recently()})`,
    }).from(centres).innerJoin(branches, eq(branches.id, centres.branchId)).leftJoin(users, eq(users.id, centres.officerId)).leftJoin(backup, eq(backup.id, centres.backupOfficerId));
  }

  @Get()
  async list(@CurrentUser() me: Me, @Query() q: PageQuery) {
    const scope = branchScope(me, q.branchId);
    const where = and(scope ? eq(centres.branchId, scope) : undefined, q.q ? or(ilike(centres.name, like(q.q)), ilike(centres.code, like(q.q))) : undefined);
    const items = await this.select().where(where).orderBy(asc(centres.name)).limit(q.pageSize).offset((q.page - 1) * q.pageSize);
    const [{ total, active }] = await this.db.select({ total: count(), active: sql<number>`count(*) filter (where ${centres.isActive} and not ${centres.suspended})::int` }).from(centres).where(where);
    const [owed] = await this.db.select({ n: sql<number>`coalesce(sum(${loans.principal} - ${loans.principalPaid}),0)::float8` }).from(loans).innerJoin(centres, eq(centres.id, loans.centreId)).where(and(where, eq(loans.status, 'active')));
    const [got] = await this.db.select({ n: sql<number>`coalesce(sum(${repayments.amount}),0)::float8` }).from(repayments).innerJoin(centres, eq(centres.id, repayments.centreId)).where(and(where, isNull(repayments.reversedAt), sql`${repayments.paidOn} >= ${recently()}`));
    return { items, summary: { active, outstanding: owed.n, collected: got.n }, total, page: q.page, pageSize: q.pageSize };
  }

  @Get(':id')
  async one(@CurrentUser() me: Me, @Param('id', IdPipe) id: number) {
    const [c] = await this.select().where(eq(centres.id, id));
    if (!c) throw notFound();
    assertBranch(me, c.branchId);
    const memberList = await this.db.select({ id: clients.id, code: clients.code, name: fullName, phone: clients.phone, status: clients.status, groupName: groups.name }).from(clients)
      .leftJoin(groupMembers, eq(groupMembers.clientId, clients.id)).leftJoin(groups, eq(groups.id, groupMembers.groupId)).where(eq(clients.centreId, id)).orderBy(asc(clients.firstName));
    const groupList = await this.db.select({ id: groups.id, code: groups.code, name: groups.name, status: groups.status }).from(groups).where(eq(groups.centreId, id)).orderBy(asc(groups.name));
    const [snapshot] = await this.db.select().from(centreSnapshots).where(eq(centreSnapshots.centreId, id)).orderBy(desc(centreSnapshots.reportOn)).limit(1);
    const [life] = await rows<any>(this.db, sql`select (select coalesce(sum(l.principal),0)::float8 from loans l where l.centre_id = ${id} and l.disbursed_on is not null) as disbursed, (select coalesce(sum(r.amount),0)::float8 from repayments r where r.centre_id = ${id} and r.reversed_at is null) as "collectedEver",
      (select sum(i.principal_paid + i.interest_paid)::float8 / nullif(sum(i.principal + i.interest), 0) * 100 from installments i join loans l on l.id = i.loan_id where l.centre_id = ${id} and i.due_on < ${today()}) as "repaymentRate"`);
    return { ...c, ...life, memberList, groupList, snapshot: snapshot ?? null };
  }

  private async check(tx: Tx, me: Me, dto: CentreDto) {
    assertBranch(me, dto.branchId);
    await checkOfficer(tx, dto.officerId, dto.branchId);
    await checkOfficer(tx, dto.backupOfficerId, dto.branchId);
    if (dto.backupOfficerId && dto.backupOfficerId === dto.officerId) throw new AppError('SAME_OFFICER');
  }

  @Post() @Can('centres.write')
  async create(@CurrentUser() me: Me, @Body() dto: CentreDto) {
    return this.db.transaction(async (tx) => {
      await this.check(tx, me, dto);
      const [c] = await tx.insert(centres).values(dto).returning();
      await audit(tx, me, 'create', 'centre', c.id, dto);
      return c;
    });
  }

  @Put(':id') @Can('centres.write')
  async update(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() dto: CentreDto) {
    return this.db.transaction(async (tx) => {
      const [old] = await tx.select().from(centres).where(eq(centres.id, id));
      if (!old) throw notFound();
      assertBranch(me, old.branchId);
      await this.check(tx, me, dto);
      if (old.branchId !== dto.branchId) {
        const [m] = await tx.select({ n: count() }).from(clients).where(eq(clients.centreId, id));
        if (m.n) throw new AppError('CENTRE_HAS_MEMBERS');
      }
      if (old.isActive && !dto.isActive) {
        const [open] = await tx.select({ id: loans.id }).from(loans).where(and(eq(loans.centreId, id), inArray(loans.status, [...OPEN_LOAN]))).limit(1);
        if (open) throw new AppError('CENTRE_HAS_LOANS');
      }
      const [c] = await tx.update(centres).set(dto).where(eq(centres.id, id)).returning();
      await audit(tx, me, 'update', 'centre', id, dto);
      return c;
    });
  }

  @Post(':id/members') @Can('centres.write', 'clients.write')
  async addMember(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() dto: MemberDto) {
    return this.db.transaction(async (tx) => {
      for (const c of memberIds(dto)) await moveToCentre(tx, me, c, id);
      return { ok: true };
    });
  }

  @Delete(':id/members/:clientId') @Can('centres.write', 'clients.write')
  async removeMember(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Param('clientId', IdPipe) clientId: number) {
    return this.db.transaction(async (tx) => {
      const [c] = await tx.select().from(clients).where(and(eq(clients.id, clientId), eq(clients.centreId, id)));
      if (!c) throw notFound();
      await moveToCentre(tx, me, clientId, null);
      return { ok: true };
    });
  }
}

/** The one place a client's centre changes: keeps groups and open loans consistent with it. */
async function moveToCentre(tx: Tx, me: Me, clientId: number, centreId: number | null) {
  const [c] = await tx.select().from(clients).where(eq(clients.id, clientId)).for('update');
  if (!c) throw notFound();
  assertBranch(me, c.branchId);
  if (c.centreId === centreId) return;
  if (centreId) {
    const [centre] = await tx.select().from(centres).where(eq(centres.id, centreId));
    if (!centre || centre.branchId !== c.branchId) throw new AppError('CENTRE_WRONG_BRANCH');
    if (!centre.isActive) throw new AppError('CENTRE_INACTIVE');
    if (centre.suspended) throw new AppError('CENTRE_SUSPENDED');
  }
  const [inGroup] = await tx.select({ id: groupMembers.groupId }).from(groupMembers).where(eq(groupMembers.clientId, clientId));
  if (inGroup) throw new AppError('CLIENT_IN_GROUP');
  const open = await tx.select({ id: loans.id }).from(loans).where(and(eq(loans.clientId, clientId), inArray(loans.status, [...OPEN_LOAN])));
  if (open.length && !centreId) throw new AppError('CLIENT_HAS_LOAN');
  if (open.length) await tx.update(loans).set({ centreId }).where(inArray(loans.id, open.map((l) => l.id)));
  await tx.update(clients).set({ centreId }).where(eq(clients.id, clientId));
  await audit(tx, me, 'change_centre', 'client', clientId, { from: c.centreId, to: centreId });
}

// ---------------------------------------------------------------- clients
class ClientDto extends createZodDto(z.object({
  nic: z.string().trim().toUpperCase().refine((v) => parseNic(v) !== null, 'INVALID_NIC'), firstName: zText(80), lastName: zText(80), phone: zPhone, email: zOptEmail,
  birthDate: optDate.nullable().refine((d) => !d || d < today(), 'INVALID_DATE'), gender: z.enum(['male', 'female', 'other']), address: zOpt(300), city: zOpt(80), district: z.enum(DISTRICTS as [string, ...string[]]).nullish(), occupation: zOpt(120), monthlyIncome: zMoney.nullish(),
  language: z.enum(['en', 'si', 'ta']).default('si'), smsOptIn: z.boolean().default(true), privacyNoticeOn: zDate.nullish(), branchId: zId, centreId: zId.nullish(), status: z.enum(['active', 'inactive', 'blacklisted']).default('active'),
})) {}
class ClientQuery extends createZodDto(z.object({ ...pageShape, centreId: zId.optional(), status: z.enum(['active', 'inactive', 'blacklisted']).optional(), ungrouped: z.enum(['true']).optional() })) {}

@ApiTags('clients')
@Controller('clients')
export class ClientsController {
  constructor(@Inject(DB) private db: Db) {}

  @Get()
  async list(@CurrentUser() me: Me, @Query() q: ClientQuery) {
    const scope = branchScope(me, q.branchId);
    const where = and(
      scope ? eq(clients.branchId, scope) : undefined, q.centreId ? eq(clients.centreId, q.centreId) : undefined, q.status ? eq(clients.status, q.status) : undefined,
      q.ungrouped ? sql`not exists (select 1 from ${groupMembers} where ${groupMembers.clientId} = ${clients.id})` : undefined,
      q.q ? or(sql`${fullName} ilike ${like(q.q)}`, ilike(clients.nic, like(q.q)), ilike(clients.code, like(q.q)), ilike(clients.phone, like(q.q))) : undefined,
    );
    const items = await this.db.select({
      id: clients.id, code: clients.code, name: fullName, nic: clients.nic, phone: clients.phone, status: clients.status, branchId: clients.branchId, centreId: clients.centreId, centreName: centres.name,
      activeLoans: sql<number>`(select count(*)::int from ${loans} where ${loans.clientId} = ${clients.id} and ${loans.status} = 'active')`,
      outstanding: sql<number>`(select coalesce(sum(${loans.principal} + ${loans.totalInterest} - ${loans.principalPaid} - ${loans.interestPaid}),0)::float8 from ${loans} where ${loans.clientId} = ${clients.id} and ${loans.status} = 'active')`,
    }).from(clients).leftJoin(centres, eq(centres.id, clients.centreId)).where(where).orderBy(desc(clients.id)).limit(q.pageSize).offset((q.page - 1) * q.pageSize);
    const [{ total }] = await this.db.select({ total: count() }).from(clients).where(where);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }

  @Get(':id')
  async one(@CurrentUser() me: Me, @Param('id', IdPipe) id: number) {
    const [row] = await this.db.select({ c: clients, centreName: centres.name, branchName: branches.name, groupId: groups.id, groupName: groups.name }).from(clients)
      .innerJoin(branches, eq(branches.id, clients.branchId)).leftJoin(centres, eq(centres.id, clients.centreId))
      .leftJoin(groupMembers, eq(groupMembers.clientId, clients.id)).leftJoin(groups, eq(groups.id, groupMembers.groupId)).where(eq(clients.id, id));
    if (!row) throw notFound();
    assertBranch(me, row.c.branchId);
    const loanList = await this.db.select({
      id: loans.id, number: loans.number, type: loans.type, status: loans.status, principal: loans.principal, appliedOn: loans.appliedOn, disbursedOn: loans.disbursedOn,
      outstanding: sql<number>`(case when ${loans.status} = 'active' then ${loans.principal} + ${loans.totalInterest} - ${loans.principalPaid} - ${loans.interestPaid} else 0 end)::float8`,
    }).from(loans).where(or(eq(loans.clientId, id), sql`exists (select 1 from ${loanAllocations} where ${loanAllocations.loanId} = ${loans.id} and ${loanAllocations.clientId} = ${id})`)).orderBy(desc(loans.id));
    const { nicKey: _k, ...c } = row.c;
    const [photo] = await rows<any>(this.db, sql`select id from documents where client_id = ${id} and kind = 'photo' and mime <> 'application/pdf' order by id desc limit 1`);
    return { ...c, photoId: photo?.id ?? null, centreName: row.centreName, branchName: row.branchName, groupId: row.groupId, groupName: row.groupName, loans: loanList };
  }

  private async save<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); } catch (e) { if (isUniqueViolation(e, 'clients_nic_key_unique')) throw new AppError('NIC_EXISTS', 409); throw e; }
  }

  @Post() @Can('clients.write')
  async create(@CurrentUser() me: Me, @Body() dto: ClientDto) {
    assertBranch(me, dto.branchId);
    const nic = parseNic(dto.nic)!;
    return this.save(() => this.db.transaction(async (tx) => {
      if (dto.centreId) {
        const [centre] = await tx.select().from(centres).where(eq(centres.id, dto.centreId));
        if (!centre || centre.branchId !== dto.branchId) throw new AppError('CENTRE_WRONG_BRANCH');
        if (!centre.isActive) throw new AppError('CENTRE_INACTIVE');
        if (centre.suspended) throw new AppError('CENTRE_SUSPENDED');
      }
      const [branch] = await tx.select({ isActive: branches.isActive }).from(branches).where(eq(branches.id, dto.branchId));
      if (!branch?.isActive) throw new AppError('BRANCH_INACTIVE');
      const [c] = await tx.insert(clients).values({
        ...dto, nicKey: nic.key, birthDate: dto.birthDate ?? nic.birthDate, createdBy: me.id, code: sql`'CL-' || lpad(nextval('client_code_seq')::text, 6, '0')`,
      }).returning({ id: clients.id, code: clients.code });
      await audit(tx, me, 'create', 'client', c.id, { code: c.code });
      return c;
    }));
  }

  @Put(':id') @Can('clients.write')
  async update(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() dto: ClientDto) {
    const nic = parseNic(dto.nic)!;
    return this.save(() => this.db.transaction(async (tx) => {
      const [old] = await tx.select().from(clients).where(eq(clients.id, id));
      if (!old) throw notFound();
      assertBranch(me, old.branchId);
      if (dto.branchId !== old.branchId) throw new AppError('BRANCH_FIXED');
      const { centreId, branchId: _b, ...rest } = dto;
      if ((centreId ?? null) !== old.centreId) await moveToCentre(tx, me, id, centreId ?? null);
      await tx.update(clients).set({ ...rest, nicKey: nic.key, birthDate: rest.birthDate ?? nic.birthDate }).where(eq(clients.id, id));
      const changed = Object.keys(rest).filter((k) => (rest as Record<string, unknown>)[k] !== (old as Record<string, unknown>)[k]);
      await audit(tx, me, 'update', 'client', id, { changed });
      return { id };
    }));
  }
}

// ---------------------------------------------------------------- groups
const MIN_MEMBERS = 3;
const groupExtras = { description: zOpt(500), meetingDay: zWeekday.nullish(), meetingTime: zTime.nullish(), venue: zOpt(200) };
class GroupDto extends createZodDto(z.object({ name: zText(120), centreId: zId, memberIds: z.array(zId).min(1, 'GROUP_TOO_SMALL').max(20), leaderId: zId.nullish(), maxMembers: z.number().int().min(3).max(20).default(5), ...groupExtras })
  .refine((g) => g.memberIds.length <= g.maxMembers, { path: ['memberIds'], message: 'GROUP_FULL' })) {}
class GroupUpdateDto extends createZodDto(z.object({ name: zText(120), leaderId: zId, maxMembers: z.number().int().min(3).max(20), status: z.enum(['forming', 'active', 'inactive', 'dissolved']), ...groupExtras })) {}

const extras = (d: GroupDto | GroupUpdateDto) => ({ description: d.description, meetingDay: d.meetingDay ?? null, meetingTime: d.meetingTime ?? null, venue: d.venue });

@ApiTags('groups')
@Controller('groups')
export class GroupsController {
  constructor(@Inject(DB) private db: Db) {}

  @Get()
  async list(@CurrentUser() me: Me, @Query() q: PageQuery) {
    const scope = branchScope(me, q.branchId);
    const where = and(scope ? eq(centres.branchId, scope) : undefined, q.q ? or(ilike(groups.name, like(q.q)), ilike(groups.code, like(q.q))) : undefined);
    const items = await this.db.select({
      id: groups.id, code: groups.code, name: groups.name, status: groups.status, centreId: groups.centreId, centreName: centres.name, maxMembers: groups.maxMembers, leaderName: fullName,
      members: sql<number>`(select count(*)::int from ${groupMembers} where ${groupMembers.groupId} = ${groups.id})`,
      outstanding: sql<number>`(select coalesce(sum(${loans.principal} + ${loans.totalInterest} - ${loans.principalPaid} - ${loans.interestPaid}),0)::float8 from ${loans} where ${loans.groupId} = ${groups.id} and ${loans.status} = 'active')`,
    }).from(groups).innerJoin(centres, eq(centres.id, groups.centreId)).leftJoin(clients, eq(clients.id, groups.leaderId)).where(where).orderBy(asc(groups.name)).limit(q.pageSize).offset((q.page - 1) * q.pageSize);
    const [{ total }] = await this.db.select({ total: count() }).from(groups).innerJoin(centres, eq(centres.id, groups.centreId)).where(where);
    const [summary] = await this.db.select({ active: sql<number>`count(*) filter (where ${groups.status} = 'active')::int`, forming: sql<number>`count(*) filter (where ${groups.status} = 'forming')::int`, members: sql<number>`coalesce(sum((select count(*) from group_members gm where gm.group_id = ${groups.id})),0)::int` }).from(groups).innerJoin(centres, eq(centres.id, groups.centreId)).where(where);
    return { items, summary, total, page: q.page, pageSize: q.pageSize };
  }

  private async load(tx: Tx, me: Me, id: number) {
    const [g] = await tx.select({ g: groups, centreName: centres.name, branchId: centres.branchId }).from(groups).innerJoin(centres, eq(centres.id, groups.centreId)).where(eq(groups.id, id));
    if (!g) throw notFound();
    assertBranch(me, g.branchId);
    return { ...g.g, centreName: g.centreName, branchId: g.branchId };
  }

  @Get(':id')
  async one(@CurrentUser() me: Me, @Param('id', IdPipe) id: number) {
    const g = await this.load(this.db, me, id);
    const memberList = await this.db.select({ id: clients.id, code: clients.code, name: fullName, phone: clients.phone, status: clients.status, joinedOn: groupMembers.joinedOn }).from(groupMembers).innerJoin(clients, eq(clients.id, groupMembers.clientId)).where(eq(groupMembers.groupId, id)).orderBy(asc(clients.firstName));
    const loanList = await this.db.select({ id: loans.id, number: loans.number, type: loans.type, status: loans.status, principal: loans.principal, appliedOn: loans.appliedOn, disbursedOn: loans.disbursedOn,
      outstanding: sql<number>`(case when ${loans.status} = 'active' then ${loans.principal} + ${loans.totalInterest} - ${loans.principalPaid} - ${loans.interestPaid} else 0 end)::float8` }).from(loans).where(eq(loans.groupId, id)).orderBy(desc(loans.id));
    const paidOut = loanList.filter((l) => l.disbursedOn);
    return { ...g, memberList, loans: loanList, loansIssued: paidOut.length, disbursed: paidOut.reduce((s, l) => s + l.principal, 0), outstanding: loanList.reduce((s, l) => s + l.outstanding, 0) };
  }

  /** Group members must belong to the group's centre and to no other group. */
  private async checkMembers(tx: Tx, centreId: number, ids: number[]) {
    const found = await tx.select({ id: clients.id }).from(clients).leftJoin(groupMembers, eq(groupMembers.clientId, clients.id))
      .where(and(inArray(clients.id, ids), eq(clients.centreId, centreId), eq(clients.status, 'active'), isNull(groupMembers.groupId)));
    if (found.length !== ids.length) throw new AppError('MEMBER_NOT_ELIGIBLE');
  }
  private async checkNoOpenLoan(tx: Tx, id: number) {
    const [open] = await tx.select({ id: loans.id }).from(loans).where(and(eq(loans.groupId, id), inArray(loans.status, [...OPEN_LOAN]))).limit(1);
    if (open) throw new AppError('GROUP_HAS_LOAN');
  }

  @Post() @Can('groups.write')
  async create(@CurrentUser() me: Me, @Body() dto: GroupDto) {
    const ids = [...new Set(dto.memberIds)];
    const leaderId = dto.leaderId ?? ids[0];
    if (!ids.includes(leaderId)) throw new AppError('LEADER_NOT_MEMBER');
    return this.db.transaction(async (tx) => {
      const [centre] = await tx.select().from(centres).where(eq(centres.id, dto.centreId));
      if (!centre) throw notFound();
      assertBranch(me, centre.branchId);
      if (!centre.isActive) throw new AppError('CENTRE_INACTIVE');
      if (centre.suspended) throw new AppError('CENTRE_SUSPENDED');
      await this.checkMembers(tx, dto.centreId, ids);
      const [g] = await tx.insert(groups).values({ ...extras(dto), name: dto.name, centreId: dto.centreId, leaderId, maxMembers: dto.maxMembers, status: ids.length < MIN_MEMBERS ? 'forming' : 'active', formedOn: today(), code: sql`'GR-' || lpad(nextval('group_code_seq')::text, 5, '0')` }).returning();
      await tx.insert(groupMembers).values(ids.map((clientId) => ({ groupId: g.id, clientId, joinedOn: today() })));
      await audit(tx, me, 'create', 'group', g.id, { name: dto.name, members: ids });
      return g;
    });
  }

  @Put(':id') @Can('groups.write')
  async update(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() dto: GroupUpdateDto) {
    return this.db.transaction(async (tx) => {
      const g = await this.load(tx, me, id);
      const members = await tx.select({ id: groupMembers.clientId }).from(groupMembers).where(eq(groupMembers.groupId, id));
      if (dto.status !== 'active' && g.status === 'active') await this.checkNoOpenLoan(tx, id);
      if (dto.status !== 'dissolved') {
        if (!members.some((m) => m.id === dto.leaderId)) throw new AppError('LEADER_NOT_MEMBER');
        if (members.length > dto.maxMembers) throw new AppError('GROUP_FULL');
        // A group is forming until it has enough people, whatever the form says.
        if (dto.status === 'active' && members.length < MIN_MEMBERS) throw new AppError('GROUP_TOO_SMALL');
        if (dto.status === 'forming' && members.length >= MIN_MEMBERS) dto = { ...dto, status: 'active' };
      }
      await tx.update(groups).set({ ...dto, ...extras(dto), ...(dto.status === 'dissolved' ? { leaderId: null } : {}) }).where(eq(groups.id, id));
      if (dto.status === 'dissolved') await tx.delete(groupMembers).where(eq(groupMembers.groupId, id));
      await audit(tx, me, 'update', 'group', id, dto);
      return { id };
    });
  }

  @Post(':id/members') @Can('groups.write')
  async add(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() dto: MemberDto) {
    return this.db.transaction(async (tx) => {
      const g = await this.load(tx, me, id);
      await this.checkNoOpenLoan(tx, id);
      const [{ n }] = await tx.select({ n: count() }).from(groupMembers).where(eq(groupMembers.groupId, id));
      const ids = memberIds(dto);
      if (g.status === 'dissolved') throw new AppError('GROUP_NOT_ACTIVE');
      if (n + ids.length > g.maxMembers) throw new AppError('GROUP_FULL');
      await this.checkMembers(tx, g.centreId, ids);
      await tx.insert(groupMembers).values(ids.map((clientId) => ({ groupId: id, clientId, joinedOn: today() })));
      if (g.status === 'forming' && n + ids.length >= MIN_MEMBERS) await tx.update(groups).set({ status: 'active' }).where(eq(groups.id, id));
      await audit(tx, me, 'add_member', 'group', id, dto);
      return { ok: true };
    });
  }

  @Delete(':id/members/:clientId') @Can('groups.write')
  async remove(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Param('clientId', IdPipe) clientId: number) {
    return this.db.transaction(async (tx) => {
      const g = await this.load(tx, me, id);
      await this.checkNoOpenLoan(tx, id);
      const members = await tx.select({ id: groupMembers.clientId }).from(groupMembers).where(eq(groupMembers.groupId, id));
      if (!members.some((m) => m.id === clientId)) throw notFound();
      if (members.length <= (g.status === 'forming' ? 1 : MIN_MEMBERS)) throw new AppError('GROUP_TOO_SMALL');
      await tx.delete(groupMembers).where(and(eq(groupMembers.groupId, id), eq(groupMembers.clientId, clientId)));
      if (g.leaderId === clientId) await tx.update(groups).set({ leaderId: members.find((m) => m.id !== clientId)!.id }).where(eq(groups.id, id));
      await audit(tx, me, 'remove_member', 'group', id, { clientId });
      return { ok: true };
    });
  }
}
