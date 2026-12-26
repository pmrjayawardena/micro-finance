import { Body, Controller, Delete, Get, HttpCode, Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown, Param, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { and, asc, count, desc, eq, sql } from 'drizzle-orm';
import type { Response } from 'express';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { audit } from '../common/audit';
import { assertBranch, branchScope, Can, CurrentUser, type Me } from '../common/auth';
import { IdPipe, pageShape, zDate, zId, zMoney, zOpt, zOptPhone, zText } from '../common/dto';
import { AppError, notFound } from '../common/errors';
import { can } from '../common/permissions';
import { config } from '../config';
import { DB, type Db, rows, type Tx } from '../db/client';
import { branches, cashCounts, centres, clients, company, complaints, documents, loans, meetings, messagesOut, users } from '../db/schema';
import { today } from '../domain/dates';
import { LoansService } from './loans';
import { queueReminders, sendQueued } from './messages';

const clientName = sql<string | null>`${clients.firstName} || ' ' || ${clients.lastName}`;

// ---------------------------------------------------------------- company
class CompanyDto extends createZodDto(z.object({ name: zText(120), registrationNo: zOpt(60), licenceNo: zOpt(60), address: zOpt(300), phone: zOptPhone, reminderDays: z.number().int().min(0).max(7) })) {}
@ApiTags('company')
@Controller('company')
export class CompanyController {
  constructor(@Inject(DB) private db: Db) {}
  @Get() async get() { const [{ id: _, ...c }] = await this.db.select().from(company); return { ...c, messagesOn: Boolean(config.smsProvider) }; }
  @Put() @Can('branches.write')
  async put(@CurrentUser() me: Me, @Body() dto: CompanyDto) { await this.db.update(company).set(dto).where(eq(company.id, 1)); await audit(this.db, me, 'update', 'company', 1, dto); return dto; }
}

// ---------------------------------------------------------------- documents
const DOC_KINDS = ['nic_front', 'nic_back', 'photo', 'address_proof', 'income_proof', 'agreement', 'guarantee', 'other'] as const;
const docOwner = { clientId: zId.optional(), loanId: zId.optional(), meetingId: zId.optional() }, oneOwner = (q: { clientId?: number; loanId?: number; meetingId?: number }) => [q.clientId, q.loanId, q.meetingId].filter(Boolean).length === 1;
class DocQuery extends createZodDto(z.object(docOwner).refine(oneOwner, 'BAD_REQUEST')) {}
class UploadQuery extends createZodDto(z.object({ ...docOwner, kind: z.enum(DOC_KINDS) }).refine(oneOwner, 'BAD_REQUEST')) {}
/** Decided from the file's own first bytes, never from its name or what the browser says. */
export function fileType(b: Buffer): string | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}
@ApiTags('documents')
@Controller('documents')
export class DocumentsController {
  constructor(@Inject(DB) private db: Db) {}
  private async owner(me: Me, q: { clientId?: number | null; loanId?: number | null; meetingId?: number | null }) {
    const [o] = q.meetingId ? await this.db.select({ b: centres.branchId }).from(meetings).innerJoin(centres, eq(centres.id, meetings.centreId)).where(eq(meetings.id, q.meetingId)) : q.clientId ? await this.db.select({ b: clients.branchId }).from(clients).where(eq(clients.id, q.clientId)) : await this.db.select({ b: loans.branchId }).from(loans).where(eq(loans.id, q.loanId!));
    if (!o) throw notFound();
    assertBranch(me, o.b);
  }
  @Get()
  async list(@CurrentUser() me: Me, @Query() q: DocQuery) {
    await this.owner(me, q);
    return this.db.select({ id: documents.id, kind: documents.kind, name: documents.name, mime: documents.mime, size: documents.size, createdAt: documents.createdAt, by: sql<string>`${users.firstName} || ' ' || ${users.lastName}` }).from(documents).leftJoin(users, eq(users.id, documents.uploadedBy))
      .where(q.meetingId ? eq(documents.meetingId, q.meetingId) : q.clientId ? eq(documents.clientId, q.clientId) : eq(documents.loanId, q.loanId!)).orderBy(desc(documents.id));
  }
  @Post() @Can('clients.write', 'loans.create', 'loans.disburse', 'meetings.write') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  async upload(@CurrentUser() me: Me, @Query() q: UploadQuery, @UploadedFile() file?: Express.Multer.File) {
    if (!file) throw new AppError('FILE_REQUIRED');
    await this.owner(me, q);
    const mime = fileType(file.buffer);
    if (!mime) throw new AppError('FILE_TYPE');
    const name = Buffer.from(file.originalname, 'latin1').toString('utf8').replace(/[\u0000-\u001f\u007f"\\/]/g, '_').slice(-120) || 'file';
    const [d] = await this.db.insert(documents).values({ clientId: q.clientId, loanId: q.loanId, meetingId: q.meetingId, kind: q.kind, name, mime, size: file.size, data: file.buffer, uploadedBy: me.id }).returning({ id: documents.id });
    await audit(this.db, me, 'upload', 'document', d.id, { kind: q.kind, name });
    return d;
  }
  /** Every opening of a personal document is recorded. */
  @Get(':id')
  async open(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Res() res: Response) {
    const [d] = await this.db.select().from(documents).where(eq(documents.id, id));
    if (!d) throw notFound();
    await this.owner(me, d);
    await audit(this.db, me, 'view', 'document', id, { kind: d.kind, name: d.name });
    res.set({ 'Content-Type': d.mime, 'Content-Disposition': `${d.mime === 'application/pdf' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(d.name)}`, 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Content-Type-Options': 'nosniff' });
    res.end(d.data);
  }
  @Delete(':id') @Can('loans.approve')
  async remove(@CurrentUser() me: Me, @Param('id', IdPipe) id: number) {
    const [d] = await this.db.select({ clientId: documents.clientId, loanId: documents.loanId, meetingId: documents.meetingId, kind: documents.kind, name: documents.name }).from(documents).where(eq(documents.id, id));
    if (!d) throw notFound();
    await this.owner(me, d);
    await this.db.delete(documents).where(eq(documents.id, id));
    await audit(this.db, me, 'delete', 'document', id, d);
    return { id };
  }
}

// ---------------------------------------------------------------- complaints
const TOPICS = ['staff_conduct', 'payment', 'fees', 'agreement', 'privacy', 'other'] as const;
class ComplaintDto extends createZodDto(z.object({ clientId: zId.nullish(), branchId: zId, complainant: zText(120), phone: zOptPhone, receivedOn: zDate, topic: z.enum(TOPICS), details: zText(2000) })) {}
class ComplaintQuery extends createZodDto(z.object({ ...pageShape, status: z.enum(['open', 'resolved']).optional() })) {}
class ResolveDto extends createZodDto(z.object({ resolution: zText(2000) })) {}
@ApiTags('complaints')
@Controller('complaints')
export class ComplaintsController {
  constructor(@Inject(DB) private db: Db) {}
  /** Managers see every complaint in their branch. Others see only what they wrote down, since a complaint may be about them. */
  private visible(me: Me, branchId?: number) { const scope = branchScope(me, branchId); return and(scope ? eq(complaints.branchId, scope) : undefined, can(me.role, 'complaints.resolve') ? undefined : eq(complaints.createdBy, me.id)); }
  @Get()
  async list(@CurrentUser() me: Me, @Query() q: ComplaintQuery) {
    const where = and(this.visible(me, q.branchId), q.status ? eq(complaints.status, q.status) : undefined);
    const items = await this.db.select({ c: complaints, branchName: branches.name, createdByName: sql<string>`${users.firstName} || ' ' || ${users.lastName}` }).from(complaints).innerJoin(branches, eq(branches.id, complaints.branchId)).leftJoin(users, eq(users.id, complaints.createdBy)).where(where).orderBy(sql`${complaints.status} = 'open' desc`, desc(complaints.id)).limit(q.pageSize).offset((q.page - 1) * q.pageSize);
    const [{ total }] = await this.db.select({ total: count() }).from(complaints).where(where);
    return { items: items.map(({ c, ...x }) => ({ ...c, ...x })), total, page: q.page, pageSize: q.pageSize };
  }
  @Post()
  async create(@CurrentUser() me: Me, @Body() dto: ComplaintDto) {
    assertBranch(me, dto.branchId);
    if (dto.receivedOn > today()) throw new AppError('DATE_IN_FUTURE');
    if (dto.clientId) { const [c] = await this.db.select({ b: clients.branchId }).from(clients).where(eq(clients.id, dto.clientId)); if (!c) throw notFound(); assertBranch(me, c.b); }
    const [c] = await this.db.insert(complaints).values({ ...dto, createdBy: me.id, code: sql`'CP-' || lpad(nextval('complaint_code_seq')::text, 5, '0')` }).returning({ id: complaints.id, code: complaints.code });
    await audit(this.db, me, 'create', 'complaint', c.id, { code: c.code });
    return c;
  }
  @Post(':id/resolve') @HttpCode(200) @Can('complaints.resolve')
  async resolve(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() dto: ResolveDto) {
    const [c] = await this.db.update(complaints).set({ status: 'resolved', resolution: dto.resolution, resolvedOn: today(), resolvedBy: me.id }).where(and(eq(complaints.id, id), eq(complaints.status, 'open'), this.visible(me))).returning({ code: complaints.code });
    if (!c) throw notFound();
    await audit(this.db, me, 'resolve', 'complaint', id, { code: c.code });
    return { id };
  }
}

// ---------------------------------------------------------------- daily cash count
class CashQuery extends createZodDto(z.object({ day: zDate.optional(), branchId: zId.optional() })) {}
class CountDto extends createZodDto(z.object({ officerId: zId, day: zDate, counted: zMoney, note: zOpt(500) })) {}
@ApiTags('cash')
@Controller('cash-counts')
export class CashController {
  constructor(@Inject(DB) private db: Db) {}
  private sheet(db: Tx, day: string, branch: number | null, officer?: number) {
    return rows<any>(db, sql`with got as (select r.received_by as id, sum(r.amount)::float8 as expected, count(*)::int as receipts from repayments r where r.paid_on = ${day} and r.method = 'cash' and r.reversed_at is null group by 1)
      select u.id, u.first_name || ' ' || u.last_name as name, b.name as "branchName", coalesce(g.expected,0) as expected, coalesce(g.receipts,0) as receipts, c.counted::float8 as counted, c.expected::float8 as "expectedThen", c.note, c.counted_at as "countedAt", x.first_name || ' ' || x.last_name as "countedByName"
      from users u left join got g on g.id = u.id left join cash_counts c on c.officer_id = u.id and c.day = ${day} left join users x on x.id = c.counted_by left join branches b on b.id = u.branch_id
      where (g.id is not null or c.id is not null) ${branch ? sql`and u.branch_id = ${branch}` : sql``} ${officer ? sql`and u.id = ${officer}` : sql``} order by name`);
  }
  @Get() @Can('cash.count')
  async list(@CurrentUser() me: Me, @Query() q: CashQuery) { const day = q.day ?? today(); return { day, items: await this.sheet(this.db, day, branchScope(me, q.branchId)) }; }
  @Post() @HttpCode(200) @Can('cash.count')
  async count(@CurrentUser() me: Me, @Body() dto: CountDto) {
    if (dto.day > today()) throw new AppError('DATE_IN_FUTURE');
    if (dto.officerId === me.id) throw new AppError('COUNT_OWN_CASH', 403);
    return this.db.transaction(async (tx) => {
      const [row] = await this.sheet(tx, dto.day, branchScope(me), dto.officerId);
      if (!row) throw notFound();
      if (row.expected !== dto.counted && !dto.note) throw new AppError('EXPLAIN_DIFFERENCE');
      const v = { expected: row.expected, counted: dto.counted, note: dto.note, countedBy: me.id, countedAt: new Date() };
      await tx.insert(cashCounts).values({ ...v, officerId: dto.officerId, day: dto.day }).onConflictDoUpdate({ target: [cashCounts.officerId, cashCounts.day], set: v });
      await audit(tx, me, 'count_cash', 'user', dto.officerId, { day: dto.day, expected: row.expected, counted: dto.counted, note: dto.note });
      return { difference: dto.counted - row.expected };
    });
  }
}

// ---------------------------------------------------------------- messages
class MessageQuery extends createZodDto(z.object({ ...pageShape, status: z.enum(['queued', 'sending', 'sent', 'failed']).optional() })) {}
@ApiTags('messages')
@Controller('messages')
export class MessagesController {
  constructor(@Inject(DB) private db: Db) {}
  @Get() @Can('messages.read')
  async list(@CurrentUser() me: Me, @Query() q: MessageQuery) {
    const scope = branchScope(me, q.branchId), where = and(scope ? eq(clients.branchId, scope) : undefined, q.status ? eq(messagesOut.status, q.status) : undefined);
    const items = await this.db.select({ id: messagesOut.id, kind: messagesOut.kind, body: messagesOut.body, phone: messagesOut.phone, status: messagesOut.status, error: messagesOut.error, createdAt: messagesOut.createdAt, sentAt: messagesOut.sentAt, clientId: clients.id, name: clientName }).from(messagesOut).innerJoin(clients, eq(clients.id, messagesOut.clientId)).where(where).orderBy(desc(messagesOut.id)).limit(q.pageSize).offset((q.page - 1) * q.pageSize);
    const [{ total }] = await this.db.select({ total: count() }).from(messagesOut).innerJoin(clients, eq(clients.id, messagesOut.clientId)).where(where);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }
  @Post(':id/retry') @HttpCode(200) @Can('messages.read')
  async retry(@CurrentUser() me: Me, @Param('id', IdPipe) id: number) {
    const [m] = await this.db.select({ status: messagesOut.status, b: clients.branchId }).from(messagesOut).innerJoin(clients, eq(clients.id, messagesOut.clientId)).where(eq(messagesOut.id, id));
    if (!m) throw notFound();
    assertBranch(me, m.b);
    if (m.status !== 'failed') throw new AppError('ALREADY_DECIDED');
    await this.db.update(messagesOut).set({ status: 'queued', attempts: 0, error: null, nextTryAt: new Date() }).where(and(eq(messagesOut.id, id), eq(messagesOut.status, 'failed')));
    await audit(this.db, me, 'retry', 'message', id);
    return { id };
  }
}

// ---------------------------------------------------------------- a client's own data
@ApiTags('clients')
@Controller('clients')
export class ClientDataController {
  constructor(@Inject(DB) private db: Db) {}
  /** Everything held about one person, for when they ask to see it. */
  @Get(':id/data') @Can('loans.approve')
  async data(@CurrentUser() me: Me, @Param('id', IdPipe) id: number) {
    const [c] = await this.db.select().from(clients).where(eq(clients.id, id));
    if (!c) throw notFound();
    assertBranch(me, c.branchId);
    const q = (s: ReturnType<typeof sql>) => rows<any>(this.db, s);
    const { nicKey: _, ...person } = c;
    const out = {
      preparedOn: today(), person,
      loans: await q(sql`select l.number, l.status, l.principal::float8, l.total_interest::float8, l.disbursed_on, l.closed_on, l.purpose, l.collateral, l.income::float8, l.expenses::float8, l.other_payments::float8 from loans l where l.client_id = ${id} or exists (select 1 from loan_allocations a where a.loan_id = l.id and a.client_id = ${id}) order by l.id`),
      payments: await q(sql`select r.receipt_no, r.paid_on, r.amount::float8, r.method, r.reversed_on from repayments r join loans l on l.id = r.loan_id where l.client_id = ${id} order by r.id`),
      attendance: await q(sql`select m.held_on, a.status from attendance a join meetings m on m.id = a.meeting_id where a.client_id = ${id} order by m.held_on`),
      documents: await q(sql`select kind, name, created_at from documents where client_id = ${id} or loan_id in (select id from loans where client_id = ${id}) order by id`),
      messages: await q(sql`select created_at, phone, body, status from messages_out where client_id = ${id} order by id`),
      complaints: await q(sql`select code, received_on, topic, status, resolution from complaints where client_id = ${id} order by id`),
      guarantorFor: await q(sql`select l.number, g.relationship from guarantors g join loans l on l.id = g.loan_id where g.nic_key = ${c.nicKey} order by g.id`),
    };
    await audit(this.db, me, 'export', 'client', id, { code: c.code });
    return out;
  }
}

// ---------------------------------------------------------------- regular work
/** Late fees and reminders are checked every hour, messages every 20 seconds. Safe to run on several servers at once. */
@Injectable()
export class Jobs implements OnApplicationBootstrap, OnApplicationShutdown {
  private timers: NodeJS.Timeout[] = [];
  private log = new Logger('Jobs');
  private busy = new Set<string>();
  constructor(@Inject(DB) private db: Db, private loansService: LoansService) {}
  onApplicationBootstrap() {
    if (process.env.JOBS === 'off') return;
    const every = (name: string, ms: number, work: () => Promise<unknown>) => { const run = async () => { if (this.busy.has(name)) return; this.busy.add(name); try { await work(); } catch (e) { this.log.error(`${name}: ${(e as Error).stack}`); } finally { this.busy.delete(name); } }; this.timers.push(setTimeout(run, 3000), setInterval(run, ms)); };
    every('late fees', 3_600_000, () => this.loansService.chargeLateFees());
    if (!config.smsProvider) return;
    // Reminders go out only in the daytime.
    every('reminders', 900_000, async () => { const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Colombo', hour: '2-digit', hour12: false }).format(new Date())); if (hour >= 9 && hour < 18) await queueReminders(this.db); });
    every('messages', 20_000, () => sendQueued(this.db));
  }
  onApplicationShutdown() { this.timers.forEach((t) => { clearTimeout(t); clearInterval(t); }); }
}
