import { Body, Controller, Get, HttpCode, Inject, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { count, desc, eq, sql } from 'drizzle-orm';
import { createZodDto } from 'nestjs-zod';
import { type Cell, ValueType, Workbook } from 'exceljs';
import { z } from 'zod';
import { audit } from '../common/audit';
import { Can, CurrentUser, hashPassword, type Me, newToken } from '../common/auth';
import { PageQuery, RangeQuery, zDate, zId, zMoney, zText } from '../common/dto';
import { AppError } from '../common/errors';
import { config } from '../config';
import { DB, type Db, rows } from '../db/client';
import { books, branches, centres, centreSnapshots, journalLines, journals, users } from '../db/schema';
import { isDate, today, weekday } from '../domain/dates';
import { assertOpenPeriod } from './ledger';

class CloseDto extends createZodDto(z.object({ through: zDate.nullable() })) {}
class JournalDto extends createZodDto(z.object({ postedOn: zDate, description: zText(200), lines: z.array(z.object({ accountId: zId, debit: zMoney, credit: zMoney })).min(2).max(30) })) {}

@ApiTags('accounting')
@Controller('accounting')
export class AccountingController {
  constructor(@Inject(DB) private db: Db) {}

  @Get('trial-balance') @Can('accounting.read')
  async trialBalance(@Query() q: RangeQuery) {
    const asOf = q.to ?? today();
    const items = await rows<any>(this.db, sql`select a.id, a.code, a.key, a.name, a.type, greatest(coalesce(sum(x.debit - x.credit),0),0)::float8 as debit, greatest(coalesce(sum(x.credit - x.debit),0),0)::float8 as credit
      from gl_accounts a left join (select l.* from journal_lines l join journal_entries j on j.id = l.journal_id where j.posted_on <= ${asOf}) x on x.account_id = a.id group by a.id order by a.code`);
    const [b] = await this.db.select().from(books);
    return { closedThrough: b?.closedThrough ?? null, asOf, items, debit: items.reduce((s, a) => s + a.debit, 0), credit: items.reduce((s, a) => s + a.credit, 0) };
  }

  @Get('journals') @Can('accounting.read')
  async journals(@Query() q: PageQuery) {
    const heads = await this.db.select().from(journals).orderBy(desc(journals.postedOn), desc(journals.id)).limit(q.pageSize).offset((q.page - 1) * q.pageSize);
    const [{ total }] = await this.db.select({ total: count() }).from(journals);
    const lines = heads.length ? await rows<any>(this.db, sql`select l.id, l.journal_id as "journalId", a.code, a.key, a.name, l.debit::float8 as debit, l.credit::float8 as credit from journal_lines l join gl_accounts a on a.id = l.account_id where l.journal_id in (${sql.join(heads.map((h) => sql`${h.id}`), sql`, `)}) order by l.id`) : [];
    return { items: heads.map((h) => ({ ...h, lines: lines.filter((l) => l.journalId === h.id) })), total, page: q.page, pageSize: q.pageSize };
  }

  /** Closes the books up to a date. Moving the date back reopens a period, which only an administrator may do. */
  @Post('close') @HttpCode(200) @Can('accounting.write')
  async close(@CurrentUser() me: Me, @Body() dto: CloseDto) {
    if (dto.through && dto.through >= today()) throw new AppError('CLOSE_TOO_LATE');
    return this.db.transaction(async (tx) => {
      const [b] = await tx.select().from(books).where(eq(books.id, 1)).for('update');
      if (b.closedThrough && (!dto.through || dto.through < b.closedThrough) && me.role !== 'admin') throw new AppError('REOPEN_ADMIN_ONLY', 403);
      await tx.update(books).set({ closedThrough: dto.through }).where(eq(books.id, 1));
      await audit(tx, me, 'close_books', 'journal', null, { from: b.closedThrough, reason: dto.through ?? '-' });
      return { closedThrough: dto.through };
    });
  }

  @Post('journals') @Can('accounting.write')
  async create(@CurrentUser() me: Me, @Body() dto: JournalDto) {
    if (dto.postedOn > today()) throw new AppError('DATE_IN_FUTURE');
    if (dto.lines.some((l) => (l.debit > 0) === (l.credit > 0))) throw new AppError('JOURNAL_LINE_INVALID');
    const debit = dto.lines.reduce((s, l) => s + l.debit, 0), credit = dto.lines.reduce((s, l) => s + l.credit, 0);
    if (debit !== credit) throw new AppError('JOURNAL_UNBALANCED');
    return this.db.transaction(async (tx) => {
      await assertOpenPeriod(tx, dto.postedOn);
      const [j] = await tx.insert(journals).values({ postedOn: dto.postedOn, description: dto.description, kind: 'manual', createdBy: me.id }).returning({ id: journals.id });
      await tx.insert(journalLines).values(dto.lines.map((l) => ({ ...l, journalId: j.id })));
      await audit(tx, me, 'post_journal', 'journal', j.id, { description: dto.description, amount: debit });
      return j;
    });
  }
}

// ---------------------------------------------------------------- Excel import
class ImportQuery extends createZodDto(z.object({ branchId: zId, reportOn: zDate, sheet: z.string().max(100).optional(), commit: z.enum(['true', 'false']).default('false') })) {}
type Row = Record<string, unknown>;
const clean = (h: unknown) => String(h ?? '').trim().toLowerCase().replace(/[\s_-]+/g, ' ');
const text = (v: unknown): string => { if (v === null || v === undefined) return ''; if (typeof v === 'object') { const o = v as any; if ('result' in o) return text(o.result); if ('richText' in o) return o.richText.map((r: any) => r.text).join(''); if ('text' in o) return String(o.text); } return String(v).trim(); };
/** Returns null when a filled-in cell is not a number, so a typo is reported instead of silently becoming zero. */
const amount = (v: unknown): number | null => { const s = text(v).replace(/,/g, '').replace(/^\((.*)\)$/, '-$1'); if (!s || s === '-') return 0; const n = Number(s); return Number.isFinite(n) ? Math.round(n * 100) : null; };
/** What a cell shows. A formula that works out to zero carries its zero only on the cell, not in its value. */
const shown = (c: Cell): unknown => (c.type === ValueType.Formula ? c.result ?? '#' : c.value);
/** The two columns of new loans are headed by the loan sizes themselves, and those change from month to month. */
const heading = (v: unknown) => { const h = clean(text(v)), sizes = /^[\d\s/,.+&]+$/.test(h) ? h.split(/[\s/+&]+/).map((x) => Number(x.replace(/[,.]/g, ''))) : []; return sizes.includes(10_000) ? 'small loans' : sizes.includes(20_000) ? 'large loans' : h; };
const MONEY = { openingBalance: 'opening blc', closingBalance: 'closing blc', collectionTotal: 'collection total', disbursedSmall: 'small loans', disbursedLarge: 'large loans', withInterest: 'with interest', writeOffOutstanding: 'write off outstanding', writeOffLoan: 'writeoff loan', excessCollection: 'excess collection' } as const;
const NEEDED = { 'centre name': 'Centre Name', 'opening blc': 'Opening Blc', 'closing blc': 'Closing Blc', 'collection total': 'Collection Total' };
/** The day of the week a centre mostly pays on, when the month shows one clearly. */
function usualDay(daily: Record<string, number>, reportOn: string) {
  const days = Object.keys(daily).map((d) => `${reportOn.slice(0, 8)}${d.padStart(2, '0')}`).filter((d) => isDate(d)).map(weekday), top = [...new Set(days)].map((d) => [d, days.filter((x) => x === d).length] as const).sort((a, b) => b[1] - a[1])[0];
  return top && top[1] >= 3 && top[1] / days.length >= 0.6 ? top[0] : null;
}

@ApiTags('imports')
@Controller('imports')
export class ImportsController {
  constructor(@Inject(DB) private db: Db) {}

  /** Head office portfolio sheet. Without commit=true it only reports what would happen. */
  @Post('portfolio') @HttpCode(200) @Can('imports.run') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  async portfolio(@CurrentUser() me: Me, @UploadedFile() file: Express.Multer.File | undefined, @Query() q: ImportQuery) {
    if (!file) throw new AppError('FILE_REQUIRED');
    const book = new Workbook();
    try { await book.xlsx.load(file.buffer as any); } catch { throw new AppError('FILE_UNREADABLE'); }
    const sheet = q.sheet ? book.getWorksheet(q.sheet) : book.worksheets[0];
    if (!sheet) throw new AppError('FILE_UNREADABLE');
    const headers: string[] = [];
    sheet.getRow(1).eachCell((c, i) => { if (i <= 200) headers[i] = heading(shown(c)); });
    for (const [h, column] of Object.entries(NEEDED)) if (!headers.includes(h)) throw new AppError('COLUMNS_MISSING', 400, { column });
    // A column that is not there must be said, not quietly read as zero.
    const absent = Object.values(MONEY).filter((h) => !headers.includes(h));
    const data: { line: number; row: Row }[] = [];
    sheet.eachRow((r, line) => { if (line === 1) return; const row: Row = {}; headers.forEach((h, i) => { if (h) row[h] = shown(r.getCell(i)); }); if (Object.values(row).some((v) => text(v))) data.push({ line, row }); });
    if (data.length > 5000) throw new AppError('FILE_TOO_LARGE');

    const lines: { line: number; centre: string; result: 'new' | 'update' | 'error'; problem?: string; warning?: string }[] = [];
    // Rows under the list with neither code nor name are the sheet's own totals and workings.
    const below = data.filter(({ row }) => !text(row['centre name']) && !text(row['centre code'])), totals: Record<string, number> = {}, days = { found: 0, unclear: 0 }, noOfficer = { rows: 0, owed: 0 };
    const commit = q.commit === 'true';
    await this.db.transaction(async (tx) => {
      const [branch] = await tx.select().from(branches).where(eq(branches.id, q.branchId));
      if (!branch) throw new AppError('NOT_FOUND', 404);
      const existing = await tx.select().from(centres);
      const staff = await tx.select({ id: users.id, first: users.firstName, last: users.lastName, email: users.email }).from(users);
      const seen = new Set<string>();
      for (const { line, row } of data.filter((d) => !below.includes(d))) {
        const name = text(row['centre name']), code = (text(row['centre code']) || `IMP-${clean(name).replace(/ /g, '-')}`).toUpperCase();
        const fail = (problem: string) => lines.push({ line, centre: name, result: 'error', problem });
        if (!name) { fail('REQUIRED'); continue; }
        if (seen.has(code)) { fail('DUPLICATE_ROW'); continue; }
        seen.add(code);
        const values: Record<string, number> = {}, daily: Record<string, number> = {};
        let bad = false;
        for (const [k, h] of Object.entries(MONEY)) { const n = amount(row[h]); if (n === null) bad = true; else values[k] = n; }
        for (let d = 1; d <= 31; d++) { const n = amount(row[String(d)]); if (n === null) bad = true; else if (n) daily[d] = n; }
        if (bad) { fail('NOT_A_NUMBER'); continue; }
        let centre = existing.find((c) => c.code === code);
        if (centre && centre.branchId !== q.branchId) { fail('CENTRE_WRONG_BRANCH'); continue; }
        for (const [k, n] of Object.entries(values)) totals[k] = (totals[k] ?? 0) + n;
        const v = values, expected = v.openingBalance + v.withInterest - v.collectionTotal + v.excessCollection + v.writeOffLoan - v.writeOffOutstanding, hasDays = headers.includes('1');
        const warning = hasDays && Object.values(daily).reduce((s, n) => s + n, 0) !== v.collectionTotal ? 'DAYS_DIFFER' : headers.includes('with interest') && Math.abs(expected - v.closingBalance) > 100 ? 'BALANCE_DIFFERS' : undefined;
        const meetingDay = usualDay(daily, q.reportOn);
        if (!centre) days[meetingDay ? 'found' : 'unclear']++;
        if (!text(row['ex name'])) { noOfficer.rows++; noOfficer.owed += v.closingBalance; }
        lines.push({ line, centre: name, result: centre ? 'update' : 'new', warning });
        if (!commit) continue;
        if (!centre) {
          const officer = text(row['ex name']);
          let officerId: number | null = null;
          if (officer) {
            const [first, ...rest] = officer.split(/\s+/), last = rest.join(' ') || '-';
            let u = staff.find((x) => `${x.first} ${x.last}`.toLowerCase() === `${first} ${last}`.toLowerCase());
            if (!u) {
              // Imported officers cannot sign in until an administrator sets an email and password for them.
              [u] = await tx.insert(users).values({ email: `imported-${newToken().slice(0, 12).toLowerCase()}@invalid.local`, passwordHash: await hashPassword(newToken()), firstName: first, lastName: last, role: 'loan_officer', branchId: q.branchId, isActive: false }).returning({ id: users.id, first: users.firstName, last: users.lastName, email: users.email });
              staff.push(u);
            }
            officerId = u.id;
          }
          [centre] = await tx.insert(centres).values({ code, name, branchId: q.branchId, officerId, ...(meetingDay ? { meetingDay } : {}) }).returning();
          existing.push(centre);
        }
        const snap = { ...values, daily, centreId: centre.id, reportOn: q.reportOn };
        await tx.insert(centreSnapshots).values(snap).onConflictDoUpdate({ target: [centreSnapshots.centreId, centreSnapshots.reportOn], set: { ...values, daily } });
      }
      if (commit) await audit(tx, me, 'import_portfolio', 'import', null, { file: file.originalname, sheet: sheet.name, reportOn: q.reportOn, rows: lines.length });
    });
    const n = (r: string) => lines.filter((l) => l.result === r).length;
    // The first row below the list normally adds the columns up; if it does, it has to agree with the rows that were read.
    const own = below[0] && Object.fromEntries((['openingBalance', 'closingBalance', 'collectionTotal'] as const).map((k) => [k, amount(below[0].row[MONEY[k]])])), agrees = own?.openingBalance && own.closingBalance ? (Object.keys(own) as (keyof typeof own)[]).every((k) => Math.abs((own[k] ?? 0) - (totals[k] ?? 0)) <= 100) : null;
    return { committed: commit, sheet: sheet.name, sheets: book.worksheets.map((s) => s.name), absent, totals, sheetTotalAgrees: agrees, skipped: below.length, warned: lines.filter((l) => l.warning).length, days, noOfficer, total: lines.length, created: n('new'), updated: n('update'), failed: n('error'), lines: lines.slice(0, 500) };
  }
}

// ---------------------------------------------------------------- assistant
class AskDto extends createZodDto(z.object({ messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().min(1).max(4000) })).min(1).max(12) })) {}
const LANG = { en: 'English', si: 'Sinhala', ta: 'Tamil' };
@ApiTags('assistant')
@Controller('assistant')
export class AssistantController {
  /** The key stays on the server, and no client or loan records are ever sent: only what the user types. */
  @Post() @HttpCode(200) @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async ask(@CurrentUser() me: Me, @Body() dto: AskDto) {
    if (!config.assistantKey) throw new AppError('ASSISTANT_OFF', 503);
    const system = `You help staff of a Sri Lankan microfinance company use their management system and understand microfinance (group lending, flat and reducing balance interest, portfolio at risk, collections). Reply in ${LANG[me.language]}, briefly and in plain text. You cannot see any records; say so if asked about a specific client or loan. Pages: / dashboard, /clients, /groups, /centres, /meetings, /loans, /loans/new, /calculator, /collections, /reports, /products, /accounting, /imports, /staff, /branches.`;
    try {
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', signal: AbortSignal.timeout(30_000), headers: { 'content-type': 'application/json', authorization: `Bearer ${config.assistantKey}` }, body: JSON.stringify({ model: config.assistantModel, temperature: 0.4, max_tokens: 800, messages: [{ role: 'system', content: system }, ...dto.messages] }) });
      if (!r.ok) throw new Error(String(r.status));
      const j = (await r.json()) as any;
      return { reply: String(j.choices?.[0]?.message?.content ?? '') };
    } catch { throw new AppError('ASSISTANT_FAILED', 502); }
  }
}
