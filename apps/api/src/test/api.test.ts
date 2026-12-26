import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import type { INestApplication } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { Workbook } from 'exceljs';
import { createApp } from '../app';
import { hashPassword } from '../common/auth';
import { type DbHandle, openDb } from '../db/client';
import { branches, users } from '../db/schema';
import { config } from '../config';
import { addDays, addMonths, today } from '../domain/dates';
import { codeAt, currentStep } from '../domain/totp';
import { LoansService } from '../modules/loans';
import { queueReminders, sendQueued } from '../modules/messages';

let h: DbHandle, app: INestApplication, base: string;
const PW = 'Testing12345', T = today();
class Session {
  cookie = '';
  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = { 'x-mf-client': 'test' }) {
    const r = await fetch(`${base}${path}`, { method, headers: { ...headers, cookie: this.cookie, ...(body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : {}) }, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie'); if (set) this.cookie = set.split(';')[0];
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null, headers: r.headers };
  }
  get = (p: string) => this.call('GET', p); post = (p: string, b: unknown = {}) => this.call('POST', p, b); put = (p: string, b: unknown) => this.call('PUT', p, b); del = (p: string) => this.call('DELETE', p);
  async ok(method: 'get' | 'del', p: string): Promise<any>; async ok(method: 'post' | 'put', p: string, b?: unknown): Promise<any>;
  async ok(method: 'get' | 'post' | 'put' | 'del', p: string, b?: unknown) { const r = await (this[method] as any)(p, b); assert.ok(r.status < 300, `${method} ${p}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; }
  async fails(code: string, p: Promise<{ status: number; body: any }>) { const r = await p; assert.ok(r.status >= 400, `expected ${code}, got ${r.status} ${JSON.stringify(r.body)}`); assert.equal(r.body.code, code, JSON.stringify(r.body)); return r; }
}
const signIn = async (email: string) => { const s = new Session(); await s.ok('post', '/auth/login', { email, password: PW }); return s; };
const MONTH = { income: 9_000_000, expenses: 3_000_000, otherPayments: 0 };
let admin: Session, manager: Session, officer: Session, field: Session, accountant: Session, other: Session;
let branchA: number, branchB: number, centre: number, product: number, serial = 100;
const newClient = async (extra = {}) => (await officer.ok('post', '/clients', { nic: `1990550${++serial}00`, firstName: 'Test', lastName: `P${serial}`, phone: '0711234567', gender: 'female', branchId: branchA, centreId: centre, ...extra })).id as number;
const applyFor = async (clientId: number, principal = 1_200_000, s = officer) => s.post('/loans', { type: 'individual', clientId, productId: product, principal, ...MONTH, plannedDisbursementOn: T, firstRepaymentOn: addMonths(T, 1) });
const activeLoan = async (daysAgo = 0) => {
  const id = (await applyFor(await newClient())).body.id;
  await manager.ok('post', `/loans/${id}/approve`);
  if (daysAgo) await h.db.execute(sql`update loans set approved_on = ${addDays(T, -daysAgo)}, first_repayment_on = ${addDays(T, -daysAgo + 7)} where id = ${id}`);
  await accountant.ok('post', `/loans/${id}/disburse`, { disbursedOn: addDays(T, -daysAgo), firstRepaymentOn: daysAgo ? addDays(T, -daysAgo + 7) : addMonths(T, 1), method: 'cash', agreementSigned: true });
  return id as number;
};
const pay = (s: Session, loanId: number, amount: number, key = `k-${loanId}-${Math.random()}`) => s.post('/repayments', { loanId, amount, paidOn: T, method: 'cash', idempotencyKey: key });
const balanced = async () => { const tb = await accountant.ok('get', '/accounting/trial-balance'); assert.equal(tb.debit, tb.credit); return Object.fromEntries(tb.items.map((a: any) => [a.key, a.debit - a.credit])) as Record<string, number>; };

before(async () => {
  h = await openDb(process.env.TEST_DATABASE_URL ? { url: process.env.TEST_DATABASE_URL } : {});
  app = await createApp(h.db); await app.listen(0, '127.0.0.1');
  base = `${(await app.getUrl()).replace('[::1]', '127.0.0.1')}/api`;
  const [a, b] = await h.db.insert(branches).values([{ code: 'A', name: 'A' }, { code: 'B', name: 'B' }]).returning(); branchA = a.id; branchB = b.id;
  const passwordHash = await hashPassword(PW);
  await h.db.insert(users).values(([['admin', null], ['manager', a.id], ['loan_officer', a.id], ['field_officer', a.id], ['accountant', null]] as const).map(([role, branchId]) => ({ email: `${role}@t.lk`, firstName: role, lastName: 'T', role, branchId, passwordHash, mustChangePassword: false })));
  await h.db.insert(users).values({ email: 'other@t.lk', firstName: 'o', lastName: 'T', role: 'manager', branchId: b.id, passwordHash, mustChangePassword: false });
  [admin, manager, officer, field, accountant, other] = await Promise.all(['admin', 'manager', 'loan_officer', 'field_officer', 'accountant', 'other'].map((r) => signIn(`${r}@t.lk`)));
  centre = (await manager.ok('post', '/centres', { code: 'c1', name: 'Centre', branchId: branchA, meetingDay: 'monday', meetingTime: '10:00', latitude: 7, longitude: 80 })).id;
  product = (await admin.ok('post', '/loan-products', { name: 'Std', minAmount: 100_000, maxAmount: 10_000_000, rateBps: 1200, interestType: 'flat', termMonths: 12, frequency: 'monthly', processingFeeBps: 200, insuranceFeeBps: 50, allowsGroupLending: true })).id;
});
after(async () => { await app?.close(); await h?.close(); });

test('nothing is readable without signing in, and nobody can register themselves', async () => {
  const anon = new Session();
  for (const p of ['/clients', '/users', '/centres', '/branches', '/dashboard', '/loan-products', '/loans', '/reports/par']) assert.equal((await anon.get(p)).status, 401, p);
  assert.equal((await anon.post('/auth/register', { role: 'admin' })).status, 404);
  assert.equal((await anon.post('/imports/portfolio')).status, 401);
});
test('state-changing requests need the app header (cross-site protection)', async () => assert.equal((await officer.call('POST', '/clients', {}, {})).status, 400));
test('password hashes and internal keys never leave the API', async () => {
  const all = JSON.stringify([await admin.ok('get', '/users'), await admin.ok('get', '/auth/me'), await officer.ok('get', `/clients/${await newClient()}`)]);
  assert.ok(!/passwordHash|scrypt|nicKey/.test(all));
});
test('five wrong passwords lock the account', async () => {
  await admin.ok('post', '/users', { email: 'lock@t.lk', firstName: 'L', lastName: 'L', role: 'admin', password: PW });
  const s = new Session();
  for (let i = 0; i < 5; i++) await s.fails('BAD_CREDENTIALS', s.post('/auth/login', { email: 'lock@t.lk', password: 'nope' }));
  await s.fails('ACCOUNT_LOCKED', s.post('/auth/login', { email: 'lock@t.lk', password: PW }));
});
test('new staff must change their password; deactivated staff are signed out at once', async () => {
  const { id } = await admin.ok('post', '/users', { email: 'new@t.lk', firstName: 'N', lastName: 'N', role: 'loan_officer', branchId: branchA, password: PW });
  const s = await signIn('new@t.lk');
  await s.fails('PASSWORD_CHANGE_REQUIRED', s.get('/clients'));
  await s.fails('VALIDATION', s.put('/auth/password', { current: PW, next: 'short1' }));
  await s.ok('put', '/auth/password', { current: PW, next: 'Another12345' });
  await s.ok('get', '/clients');
  await admin.ok('put', `/users/${id}`, { email: 'new@t.lk', firstName: 'N', lastName: 'N', role: 'loan_officer', branchId: branchA, isActive: false });
  assert.equal((await s.get('/clients')).status, 401);
});
test('roles limit what each person can do', async () => {
  await field.fails('FORBIDDEN', field.post('/loans', {})); await officer.fails('FORBIDDEN', officer.post('/loans/1/approve')); await officer.fails('FORBIDDEN', officer.get('/users'));
  await manager.fails('FORBIDDEN', manager.post('/branches', {})); await field.fails('FORBIDDEN', field.get('/accounting/trial-balance'));
});
test('branches cannot see each other', async () => {
  const c = await newClient(), l = await activeLoan();
  for (const p of [`/clients/${c}`, `/loans/${l}`, `/centres/${centre}`]) assert.equal((await other.get(p)).status, 404, p);
  assert.equal((await other.ok('get', `/clients?branchId=${branchA}`)).total, 0);
  assert.equal((await pay(other, l, 1000)).status, 404);
  assert.equal((await other.ok('get', '/dashboard')).outstanding, 0);
});
test('one person cannot be registered twice, even under the old NIC format', async () => {
  const base = { firstName: 'A', lastName: 'B', phone: '0711234567', gender: 'female', branchId: branchA };
  await officer.ok('post', '/clients', { ...base, nic: '856234567V' });
  await officer.fails('NIC_EXISTS', officer.post('/clients', { ...base, nic: '198562304567' }));
  const r = await officer.fails('VALIDATION', officer.post('/clients', { ...base, nic: '1', phone: '1' }));
  assert.deepEqual(r.body.fields.map((f: any) => f.code).sort(), ['INVALID_NIC', 'INVALID_PHONE']);
});
test('loan lifecycle: apply, approve, pay out, repay, close; the books stay balanced', async () => {
  const before = await balanced();
  const { id } = (await applyFor(await newClient())).body;
  await accountant.fails('WRONG_LOAN_STATUS', accountant.post(`/loans/${id}/disburse`, { disbursedOn: T, firstRepaymentOn: addMonths(T, 1), method: 'cash', agreementSigned: true }));
  await manager.ok('post', `/loans/${id}/approve`);
  await manager.fails('WRONG_LOAN_STATUS', manager.post(`/loans/${id}/approve`));
  await accountant.ok('post', `/loans/${id}/disburse`, { disbursedOn: T, firstRepaymentOn: addMonths(T, 1), method: 'cash', agreementSigned: true });
  let l = await officer.ok('get', `/loans/${id}`);
  assert.equal(l.outstanding, 1_344_000); assert.equal(l.netDisbursed, 1_170_000); assert.equal(l.schedule.length, 12);
  let now = await balanced();
  assert.equal(now.cash - before.cash, -1_170_000); assert.equal(now.loans_receivable - before.loans_receivable, 1_200_000); assert.equal(now.fee_income - before.fee_income, -24_000); assert.equal(now.insurance_payable - before.insurance_payable, -6_000);

  await officer.fails('OVERPAYMENT', pay(officer, id, 1_344_001));
  await field.ok('post', '/repayments', { loanId: id, amount: 112_000, paidOn: T, method: 'cash', idempotencyKey: `first-pay-${id}` });
  l = await officer.ok('get', `/loans/${id}`);
  assert.equal(l.interestPaid, 12_000); assert.equal(l.principalPaid, 100_000); assert.equal(l.outstanding, 1_232_000);
  assert.equal((await pay(officer, id, 1_232_000)).body.closed, true);
  l = await officer.ok('get', `/loans/${id}`);
  assert.equal(l.status, 'closed'); assert.equal(l.outstanding, 0);
  now = await balanced();
  assert.equal(now.loans_receivable, before.loans_receivable); assert.equal(now.interest_income - before.interest_income, -144_000);
  await officer.fails('LOAN_NOT_ACTIVE', pay(officer, id, 100));
});
test('nobody approves their own loan or write-off', async () => {
  const { id } = (await applyFor(await newClient(), 1_200_000, manager)).body;
  await manager.fails('SELF_APPROVAL', manager.post(`/loans/${id}/approve`));
});
test('a double click or retry records one payment', async () => {
  const id = await activeLoan();
  const r = await Promise.all([1, 2, 3].map(() => pay(officer, id, 5000, `same-pay-${id}`)));
  assert.equal(new Set(r.map((x) => x.body.receiptNo)).size, 1);
  assert.equal((await officer.ok('get', `/loans/${id}`)).repayments.length, 1);
});
test('two officers paying at the same moment cannot take a loan below zero', async () => {
  const id = await activeLoan();
  const r = await Promise.all([1, 2, 3].map(() => pay(officer, id, 700_000)));
  assert.equal(r.filter((x) => x.status === 201).length, 1);
  assert.equal((await officer.ok('get', `/loans/${id}`)).outstanding, 644_000);
});
test('reversing a payment restores the loan and keeps the receipt', async () => {
  const id = await activeLoan(), before = await balanced();
  const { id: r } = (await pay(officer, id, 1_344_000)).body;
  await officer.fails('FORBIDDEN', officer.post(`/repayments/${r}/reverse`, { reason: 'x' }));
  await manager.ok('post', `/repayments/${r}/reverse`, { reason: 'Wrong client' });
  const l = await officer.ok('get', `/loans/${id}`);
  assert.equal(l.status, 'active'); assert.equal(l.outstanding, 1_344_000); assert.equal(l.repayments.length, 1); assert.equal(l.repayments[0].reversalReason, 'Wrong client');
  assert.ok(l.schedule.every((s: any) => s.principalPaid === 0 && s.interestPaid === 0));
  assert.deepEqual(await balanced(), before);
  await manager.fails('ALREADY_REVERSED', manager.post(`/repayments/${r}/reverse`, { reason: 'x' }));
});
test('overdue is the missed installments, not a share of the balance', async () => {
  const id = await activeLoan(75); // due 68 days ago, then monthly: 3 missed
  const l = await officer.ok('get', `/loans/${id}`);
  assert.equal(l.overdue, 3 * 112_000); assert.equal(l.daysOverdue, 68);
  const row = (await officer.ok('get', '/reports/arrears')).items.find((x: any) => x.id === id);
  assert.equal(row.overdue, 336_000); assert.equal(row.missed, 3); assert.equal(row.daysOverdue, 68);
  const par = await officer.ok('get', '/reports/par');
  assert.ok(par.buckets.find((b: any) => b.bucket === 'd61_90').loans >= 1);
  assert.ok(Math.abs(par.buckets.reduce((s: number, b: any) => s + b.share, 0) - 100) < 1e-6);
  await pay(officer, id, 336_000);
  assert.equal((await officer.ok('get', `/loans/${id}`)).daysOverdue, 0);
});
test('write-off needs a second person and posts the loss', async () => {
  const id = await activeLoan(), before = await balanced();
  const w = await manager.ok('post', `/loans/${id}/write-off`, { reason: 'Cannot be found' });
  await manager.fails('SELF_APPROVAL', manager.post(`/write-offs/${w.id}/approve`));
  await admin.ok('post', `/write-offs/${w.id}/approve`);
  assert.equal((await officer.ok('get', `/loans/${id}`)).status, 'written_off');
  const now = await balanced(); assert.equal(now.loan_losses - before.loan_losses, 1_200_000); assert.equal(now.loans_receivable - before.loans_receivable, -1_200_000);
});
test('group loans: members only, and shares must add up', async () => {
  const ids = [await newClient(), await newClient(), await newClient()], outsider = await newClient();
  await officer.fails('VALIDATION', officer.post('/groups', { name: 'G', centreId: centre, memberIds: [] }));
  const g = await officer.ok('post', '/groups', { name: 'G', centreId: centre, memberIds: ids });
  await officer.fails('MEMBER_NOT_ELIGIBLE', officer.post('/groups', { name: 'G2', centreId: centre, memberIds: ids }));
  const body = (allocations: any[]) => ({ type: 'group', groupId: g.id, productId: product, principal: 900_000, ...MONTH, plannedDisbursementOn: T, firstRepaymentOn: addMonths(T, 1), allocations });
  await officer.fails('ALLOCATION_MISMATCH', officer.post('/loans', body(ids.map((clientId) => ({ clientId, amount: 200_000 })))));
  await officer.fails('ALLOCATION_NOT_MEMBER', officer.post('/loans', body([{ clientId: outsider, amount: 900_000 }])));
  await officer.ok('post', '/loans', body(ids.map((clientId) => ({ clientId, amount: 300_000 }))));
  await officer.fails('GROUP_HAS_LOAN', officer.del(`/groups/${g.id}/members/${ids[0]}`));
});
test('meeting collections reach the loans, all or nothing', async () => {
  const id = await activeLoan(75), l = await officer.ok('get', `/loans/${id}`);
  const m = await field.ok('post', '/meetings', { centreId: centre, heldOn: T, startTime: '10:00' });
  await field.fails('MEETING_EXISTS', field.post('/meetings', { centreId: centre, heldOn: T, startTime: '11:00' }));
  const { sheet } = await field.ok('get', `/meetings/${m.id}`);
  assert.equal(sheet.loans.find((x: any) => x.id === id).due, 336_000);
  const attendance = [{ clientId: l.clientId, status: 'present' }], gps = { latitude: 7.01, longitude: 80, accuracy: 10 };
  const good = await activeLoan();
  await field.fails('OVERPAYMENT', field.post(`/meetings/${m.id}/complete`, { attendance, gps, collections: [{ loanId: id, amount: 1000 }, { loanId: good, amount: 99_000_000 }] }));
  assert.equal((await officer.ok('get', `/loans/${id}`)).repayments.length, 0, 'a failed sheet must record nothing');
  const done = await field.ok('post', `/meetings/${m.id}/complete`, { attendance, gps, collections: [{ loanId: id, amount: 336_000 }] });
  assert.ok(done.distanceMetres > 1000 && done.distanceMetres < 1200);
  assert.equal((await officer.ok('get', `/loans/${id}`)).overdue, 0);
  await field.fails('MEETING_LOCKED', field.post(`/meetings/${m.id}/complete`, { attendance: [], collections: [] }));
  const rep = await officer.ok('get', '/meetings/report'); assert.equal(rep.collected, 336_000); assert.equal(rep.attendanceRate, 100);
});
test('the ledger and audit trail cannot be edited, even directly in the database', async () => {
  await assert.rejects(h.db.execute(sql`update journal_lines set debit = 1`)); await assert.rejects(h.db.execute(sql`delete from audit_log`));
  await accountant.fails('JOURNAL_UNBALANCED', accountant.post('/accounting/journals', { postedOn: T, description: 'x', lines: [{ accountId: 1, debit: 100, credit: 0 }, { accountId: 2, debit: 0, credit: 99 }] }));
});
test('Excel import previews first, reports bad cells, and can be repeated', async () => {
  const wb = new Workbook(), ws = wb.addWorksheet('x');
  ws.addRow(['EX NAME', 'Centre Name', 'Centre code', ' Opening Blc ', ' Closing Blc ', ' Collection Total ', '1']);
  ws.addRow(['Kamal Silva', 'Imported', 'imp1', '1,000.50', 900, 100.5, 50]); ws.addRow(['', 'Broken', 'imp2', 'abc', 0, 0, 0]);
  const buf = await wb.xlsx.writeBuffer(); const form = () => { const f = new FormData(); f.append('file', new Blob([buf as ArrayBuffer]), 'p.xlsx'); return f; };
  const q = `/imports/portfolio?branchId=${branchA}&reportOn=${T}`;
  const p = await admin.ok('post', q, form()); assert.deepEqual([p.committed, p.created, p.failed], [false, 1, 1]);
  assert.equal((await admin.ok('get', '/centres?q=imp1')).total, 0);
  await admin.ok('post', `${q}&commit=true`, form());
  const c = (await admin.ok('get', '/centres?q=imp1')).items[0]; assert.equal(c.officerName, 'Kamal Silva');
  assert.equal((await admin.ok('get', `/centres/${c.id}`)).snapshot.openingBalance, 100_050);
  assert.equal((await admin.ok('post', `${q}&commit=true`, form())).updated, 1);
});
// ---- second audit ----
test('impossible ids and unstorable text give clean errors, never a crash', async () => {
  for (const p of ['clients', 'loans', 'groups', 'centres', 'meetings', 'repayments']) for (const id of ['99999999999', '2147483648', '0', '-1', 'abc']) assert.equal((await admin.get(`/${p}/${id}`)).status, 404, `${p}/${id}`);
  for (const p of ['/clients?q=%00', '/clients?centreId=99999999999', '/loans?branchId=99999999999', '/reports/par?centreId=99999999999', '/reports/collections?from=0001-01-01&to=9999-12-31']) assert.equal((await admin.get(p)).status, 400, p);
  assert.equal((await officer.post('/clients', { nic: '199055099001', firstName: 'a\u0000', lastName: 'B', phone: '0711234567', gender: 'female', branchId: branchA })).status, 400);
});
test('nobody under 18 can borrow, alone or in a group', async () => {
  const minor = await newClient({ nic: `20105500${++serial}0`.padEnd(12, '0') });
  await officer.fails('UNDER_AGE', applyFor(minor));
  const ids = [await newClient(), await newClient(), minor], g = await officer.ok('post', '/groups', { name: 'Y', centreId: centre, memberIds: ids });
  await officer.fails('UNDER_AGE', officer.post('/loans', { type: 'group', groupId: g.id, productId: product, principal: 900_000, ...MONTH, plannedDisbursementOn: T, firstRepaymentOn: addMonths(T, 1), allocations: ids.map((clientId) => ({ clientId, amount: 300_000 })) }));
});
test('a client blocked after applying is not approved or paid', async () => {
  const c = await newClient(), full = await officer.ok('get', `/clients/${c}`), { id } = (await applyFor(c)).body, set = (status: string) => officer.ok('put', `/clients/${c}`, { ...full, status });
  await set('blacklisted'); await manager.fails('CLIENT_NOT_ACTIVE', manager.post(`/loans/${id}/approve`));
  await set('active'); await manager.ok('post', `/loans/${id}/approve`);
  await set('blacklisted'); await accountant.fails('CLIENT_NOT_ACTIVE', accountant.post(`/loans/${id}/disburse`, { disbursedOn: T, firstRepaymentOn: addMonths(T, 1), method: 'cash', agreementSigned: true }));
});
test('a blocked client who still owes stays visible on the collection sheet', async () => {
  const id = await activeLoan(75), { clientId } = await officer.ok('get', `/loans/${id}`), full = await officer.ok('get', `/clients/${clientId}`);
  await officer.ok('put', `/clients/${clientId}`, { ...full, status: 'inactive' });
  const m = await manager.ok('post', '/meetings', { centreId: centre, heldOn: addDays(T, 1), startTime: '10:00' }), { sheet } = await manager.ok('get', `/meetings/${m.id}`), shown = new Set(sheet.members.map((x: any) => x.id));
  assert.ok(shown.has(clientId)); assert.ok(sheet.loans.every((l: any) => l.clientId === null || shown.has(l.clientId)), 'no loan may be collected without its member showing');
});
test('first installment must fall within a year', async () => { await officer.fails('FIRST_PAYMENT_TOO_LATE', officer.post('/loans', { type: 'individual', clientId: await newClient(), productId: product, principal: 1_200_000, ...MONTH, plannedDisbursementOn: T, firstRepaymentOn: addMonths(T, 13) })); });
test('officers cannot backdate payments beyond a week; managers can', async () => {
  const loanId = await activeLoan(75), body = (n: number) => ({ loanId, amount: 1000, paidOn: addDays(T, -n), method: 'cash', idempotencyKey: `back-${loanId}-${n}` });
  await field.fails('BACKDATE_LIMIT', field.post('/repayments', body(8))); await field.ok('post', '/repayments', body(7)); await manager.ok('post', '/repayments', body(30));
});
test('an inactive centre takes no new work, and one with open loans cannot be made inactive', async () => {
  const body = { code: 'idle', name: 'Idle', branchId: branchA, meetingDay: 'monday', meetingTime: '10:00' }, idle = (await manager.ok('post', '/centres', body)).id;
  await manager.ok('put', `/centres/${idle}`, { ...body, isActive: false });
  await manager.fails('CENTRE_INACTIVE', manager.post('/meetings', { centreId: idle, heldOn: T, startTime: '10:00' }));
  await manager.fails('CENTRE_INACTIVE', manager.post(`/centres/${idle}/members`, { clientId: await newClient() }));
  await manager.fails('CENTRE_HAS_LOANS', manager.put(`/centres/${centre}`, { ...body, code: 'c1', isActive: false }));
});
test('paying a loan off settles a waiting write-off request', async () => {
  const id = await activeLoan(); await officer.ok('post', `/loans/${id}/write-off`, { reason: 'x' }); assert.equal((await pay(officer, id, 1_344_000)).status, 201);
  assert.equal((await officer.ok('get', `/loans/${id}`)).writeOff.status, 'rejected');
});
test('a language chosen on the sign-in page is kept', async () => {
  const s = new Session(); assert.equal((await s.ok('post', '/auth/login', { email: 'other@t.lk', password: PW, language: 'ta' })).language, 'ta'); assert.equal((await s.ok('get', '/auth/me')).language, 'ta');
});
test('closed periods refuse every posting; only an administrator reopens them', async () => {
  const id = await activeLoan(75), through = addDays(T, -10), old = { loanId: id, amount: 1000, paidOn: addDays(T, -20), method: 'cash', idempotencyKey: `closed-${id}` };
  await accountant.fails('CLOSE_TOO_LATE', accountant.post('/accounting/close', { through: T })); await manager.fails('FORBIDDEN', manager.post('/accounting/close', { through }));
  await accountant.ok('post', '/accounting/close', { through });
  const e = await manager.fails('PERIOD_CLOSED', manager.post('/repayments', old)); assert.equal(e.body.params.date, through);
  await accountant.fails('PERIOD_CLOSED', accountant.post('/accounting/journals', { postedOn: through, description: 'x', lines: [{ accountId: 1, debit: 100, credit: 0 }, { accountId: 2, debit: 0, credit: 100 }] }));
  assert.equal((await officer.ok('get', `/loans/${id}`)).repayments.length, 0);
  await accountant.fails('REOPEN_ADMIN_ONLY', accountant.post('/accounting/close', { through: null }));
  await admin.ok('post', '/accounting/close', { through: null }); await manager.ok('post', '/repayments', old);
});
test('counts on branches and products are right, and every report answers', async () => {
  const b = (await admin.ok('get', '/branches')).find((x: any) => x.id === branchB); assert.deepEqual([b.centres, b.clients, b.staff], [0, 0, 1]);
  const [p] = await admin.ok('get', '/loan-products'); assert.ok(p.loans > 5);
  for (const r of ['/dashboard', '/reports/performance', '/reports/par', '/reports/arrears', '/reports/collections', '/meetings/report', '/audit', '/accounting/journals', '/write-offs', '/repayments', '/loans']) await admin.ok('get', r);
});

// ---- third round: the 2026 lending law, and what other systems offer ----
const T3 = { type: 'individual', plannedDisbursementOn: T, firstRepaymentOn: addMonths(T, 1), ...MONTH };
const makeProduct = async (extra = {}) => (await admin.ok('post', '/loan-products', { name: `P${++serial}`, minAmount: 100_000, maxAmount: 10_000_000, rateBps: 1200, interestType: 'flat', termMonths: 12, frequency: 'monthly', ...extra })).id as number;
const loanOn = async (productId: number, daysAgo: number, principal = 1_200_000) => {
  const { id } = await officer.ok('post', '/loans', { ...T3, clientId: await newClient(), productId, principal });
  await manager.ok('post', `/loans/${id}/approve`); await h.db.execute(sql`update loans set approved_on = ${addDays(T, -daysAgo)}, first_repayment_on = ${addDays(T, -daysAgo + 7)} where id = ${id}`);
  await accountant.ok('post', `/loans/${id}/disburse`, { disbursedOn: addDays(T, -daysAgo), firstRepaymentOn: addDays(T, -daysAgo + 7), method: 'cash', agreementSigned: true });
  return id as number;
};
const loansApi = () => app.get(LoansService);
test('interest can never pass the amount lent', async () => {
  const v = await admin.fails('VALIDATION', admin.post('/loan-products', { name: 'Dear', minAmount: 100_000, maxAmount: 1_000_000, rateBps: 6000, interestType: 'flat', termMonths: 24, frequency: 'monthly' }));
  assert.equal(v.body.fields[0].code, 'INTEREST_ABOVE_PRINCIPAL');
  const p = await makeProduct({ rateBps: 6000 });
  await officer.fails('INTEREST_ABOVE_PRINCIPAL', officer.post('/loans', { ...T3, clientId: await newClient(), productId: p, principal: 1_200_000, termMonths: 21 }));
  await officer.ok('post', '/loans', { ...T3, clientId: await newClient(), productId: p, principal: 1_200_000, termMonths: 20 });
});
test('the agreement must be signed before pay-out, and the real yearly cost is kept', async () => {
  const { id } = (await applyFor(await newClient())).body; await manager.ok('post', `/loans/${id}/approve`);
  const body = { disbursedOn: T, firstRepaymentOn: addMonths(T, 1), method: 'cash' };
  await accountant.fails('AGREEMENT_NOT_SIGNED', accountant.post(`/loans/${id}/disburse`, body)); await accountant.fails('DATES_NOT_AS_SIGNED', accountant.post(`/loans/${id}/disburse`, { ...body, agreementSigned: true, firstRepaymentOn: addDays(T, 9) })); await accountant.ok('post', `/loans/${id}/disburse`, { ...body, agreementSigned: true });
  const l = await officer.ok('get', `/loans/${id}`); assert.equal(l.agreementSignedOn, T); assert.ok(l.effectiveRateBps > 2700 && l.effectiveRateBps < 3100, `12% flat plus fees costs about 29% a year, got ${l.effectiveRateBps}`);
});
test('lending beyond what the month can carry must be explained', async () => {
  const { id } = await officer.ok('post', '/loans', { ...T3, clientId: await newClient(), productId: product, principal: 1_200_000, income: 300_000, expenses: 200_000 });
  assert.equal((await officer.ok('get', `/loans/${id}`)).monthLeft, 300_000 - 200_000 - 112_000);
  await manager.fails('EXPLAIN_AFFORDABILITY', manager.post(`/loans/${id}/approve`)); await manager.ok('post', `/loans/${id}/approve`, { note: 'Husband pays half' });
});
test('late fees: once per missed installment after the days of grace, paid last, never above the legal limit', async () => {
  const p = await makeProduct({ lateFeeFixed: 5_000, lateFeeBps: 200, graceDays: 5 }), id = await loanOn(p, 75), before = await balanced(); // three missed, all past grace
  await loansApi().chargeLateFees(); await loansApi().chargeLateFees();
  let l = await officer.ok('get', `/loans/${id}`); const each = 7_200; // 50.00 + 2% of 1,120.00, whole rupees
  assert.equal(l.feesDue, 3 * each); assert.equal(l.dueNow, 336_000 + 3 * each); assert.equal(l.overdue, 336_000);
  await pay(officer, id, 336_000); l = await officer.ok('get', `/loans/${id}`); assert.equal(l.feesDue, 3 * each, 'installments come first');
  await officer.fails('FORBIDDEN', officer.post(`/loans/${id}/waive-fees`, { amount: 100, reason: 'x' })); await manager.fails('WAIVE_TOO_MUCH', manager.post(`/loans/${id}/waive-fees`, { amount: 3 * each + 1, reason: 'x' }));
  await manager.ok('post', `/loans/${id}/waive-fees`, { amount: each, reason: 'Flood' });
  await officer.fails('OVERPAYMENT', pay(officer, id, 1_008_000 + 2 * each + 1));
  const r = await pay(officer, id, 1_008_000 + 2 * each); assert.equal(r.body.closed, true);
  let now = await balanced(); assert.equal(now.late_fee_income - (before.late_fee_income ?? 0), -2 * each);
  await manager.ok('post', `/repayments/${r.body.id}/reverse`, { reason: 'x' }); l = await officer.ok('get', `/loans/${id}`); assert.equal(l.status, 'active'); assert.equal(l.feesDue, 2 * each); now = await balanced(); assert.equal(now.late_fee_income, before.late_fee_income);
  const cap = await makeProduct({ rateBps: 9900, lateFeeFixed: 10_000 }), full = await loanOn(cap, 75); await loansApi().chargeLateFees(); l = await officer.ok('get', `/loans/${full}`);
  assert.equal(l.totalInterest + l.feesCharged, 1_200_000 - (1_200_000 - l.totalInterest - l.feesCharged)); assert.ok(l.totalInterest + l.feesCharged <= l.principal); assert.equal(l.feesCharged, 12_000);
});
test('a loan with only late fees left closes when they are forgiven', async () => {
  const id = await loanOn(await makeProduct({ lateFeeFixed: 5_000 }), 20); await loansApi().chargeLateFees(); await pay(officer, id, 1_344_000);
  assert.equal((await officer.ok('get', `/loans/${id}`)).status, 'active'); await manager.ok('post', `/loans/${id}/waive-fees`, { amount: 5_000, reason: 'x' }); assert.equal((await officer.ok('get', `/loans/${id}`)).status, 'closed');
});
test('rescheduling moves what is owed, adds nothing, and survives a later reversal', async () => {
  const id = await activeLoan(75), r1 = (await pay(officer, id, 150_000)).body.id, r2 = (await pay(officer, id, 100_000)).body.id;
  await manager.ok('post', `/repayments/${r2}/reverse`, { reason: 'x' });
  const body = { installments: 7, firstDueOn: addDays(T, 30), reason: 'Flood', agreed: true };
  await officer.fails('FORBIDDEN', officer.post(`/loans/${id}/reschedule`, body)); await manager.fails('CHANGE_NOT_AGREED', manager.post(`/loans/${id}/reschedule`, { ...body, agreed: false }));
  await manager.ok('post', `/loans/${id}/reschedule`, body);
  let l = await officer.ok('get', `/loans/${id}`); const sum = (k: string) => l.schedule.reduce((s: number, x: any) => s + x[k], 0);
  assert.equal(l.outstanding, 1_194_000); assert.equal(l.overdue, 0); assert.equal(l.nextDueOn, body.firstDueOn); assert.equal(l.reschedules.length, 1); assert.equal(l.signedSchedule.length, 12);
  assert.equal(sum('principal'), 1_200_000); assert.equal(sum('interest'), 144_000); assert.equal(l.schedule.filter((x: any) => x.dueOn >= body.firstDueOn).length, 7);
  await manager.ok('post', `/repayments/${r1}/reverse`, { reason: 'x' }); l = await officer.ok('get', `/loans/${id}`); assert.equal(l.outstanding, 1_344_000); assert.equal(l.overdue, 150_000);
  assert.equal((await pay(officer, id, 1_344_000)).body.closed, true); await balanced(); assert.ok((await officer.ok('get', '/reports/par')).rescheduled);
});
test('money recovered after a write-off is income, and can be reversed', async () => {
  const id = await activeLoan(), w = await officer.ok('post', `/loans/${id}/write-off`, { reason: 'x' }); await manager.ok('post', `/write-offs/${w.id}/approve`);
  const before = await balanced(), r = (await pay(officer, id, 50_000)).body; let now = await balanced();
  assert.equal(now.recoveries - before.recoveries, -50_000); assert.equal(now.loans_receivable, before.loans_receivable); assert.equal(now.interest_income, before.interest_income);
  const l = await officer.ok('get', `/loans/${id}`); assert.equal(l.status, 'written_off'); assert.equal(l.recoverable, 1_294_000);
  await officer.fails('OVERPAYMENT', pay(officer, id, 1_294_001)); await manager.ok('post', `/repayments/${r.id}/reverse`, { reason: 'x' }); now = await balanced(); assert.equal(now.recoveries, before.recoveries); assert.equal((await officer.ok('get', `/loans/${id}`)).status, 'written_off');
});
test('guarantors: as many as the product asks for, and never the borrower', async () => {
  const p = await makeProduct({ guarantorsRequired: 1 }), clientId = await newClient(), { nic } = await officer.ok('get', `/clients/${clientId}`), { id } = await officer.ok('post', '/loans', { ...T3, clientId, productId: p, principal: 1_200_000 }), g = { name: 'G', nic: '801234567V', phone: '0711234567' };
  await manager.fails('GUARANTORS_MISSING', manager.post(`/loans/${id}/approve`)); await officer.fails('GUARANTOR_IS_BORROWER', officer.post(`/loans/${id}/guarantors`, { ...g, nic }));
  await officer.ok('post', `/loans/${id}/guarantors`, g); await officer.fails('GUARANTOR_EXISTS', officer.post(`/loans/${id}/guarantors`, { ...g, nic: '198012304567' })); await other.fails('NOT_FOUND', other.post(`/loans/${id}/guarantors`, g)); await manager.ok('post', `/loans/${id}/approve`);
});
test('documents: real file type, own branch only, and every opening is recorded', async () => {
  const c = await newClient(), png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 7)]), form = (b: Buffer, n: string) => { const f = new FormData(); f.append('file', new Blob([new Uint8Array(b)], { type: 'image/png' }), n); return f; };
  await officer.fails('FILE_TYPE', officer.post(`/documents?clientId=${c}&kind=nic_front`, form(Buffer.from('<html><script>'), 'x.png'))); await other.fails('NOT_FOUND', other.post(`/documents?clientId=${c}&kind=nic_front`, form(png, 'x.png')));
  await officer.fails('FILE_TOO_LARGE', officer.post(`/documents?clientId=${c}&kind=nic_front`, form(Buffer.concat([png, Buffer.alloc(6 * 1024 * 1024)]), 'x.png')));
  const { id } = await officer.ok('post', `/documents?clientId=${c}&kind=nic_front`, form(png, 'හැඳුනුම්පත.png')); assert.equal((await officer.ok('get', `/documents?clientId=${c}`))[0].name, 'හැඳුනුම්පත.png');
  const raw = await fetch(`${base}/documents/${id}`, { headers: { cookie: officer.cookie } }); assert.deepEqual(Buffer.from(await raw.arrayBuffer()), png); assert.equal(raw.headers.get('content-type'), 'image/png'); assert.match(raw.headers.get('cache-control')!, /no-store/);
  assert.equal((await other.get(`/documents/${id}`)).status, 404); assert.ok((await admin.ok('get', '/audit?entity=document')).items.some((a: any) => a.action === 'view' && a.entityId === String(id)));
  await officer.fails('FORBIDDEN', officer.del(`/documents/${id}`)); await manager.ok('del', `/documents/${id}`); assert.equal((await officer.get(`/documents/${id}`)).status, 404);
});
test('complaints: staff see only what they wrote; managers settle them', async () => {
  const body = { branchId: branchA, complainant: 'Mrs X', receivedOn: T, topic: 'staff_conduct', details: 'Rude' }, c = await field.ok('post', '/complaints', body);
  assert.equal((await officer.ok('get', '/complaints')).total, 0); assert.equal((await other.ok('get', '/complaints')).total, 0); assert.equal((await manager.ok('get', '/complaints')).total, 1); await field.fails('NOT_FOUND', field.post('/complaints', { ...body, branchId: branchB }));
  await field.fails('FORBIDDEN', field.post(`/complaints/${c.id}/resolve`, { resolution: 'x' })); await other.fails('NOT_FOUND', other.post(`/complaints/${c.id}/resolve`, { resolution: 'x' })); await manager.ok('post', `/complaints/${c.id}/resolve`, { resolution: 'Apologised' });
});
test('cash count: compared with receipts, differences explained, never one\'s own', async () => {
  const id = await activeLoan(); await pay(officer, id, 10_000); const row = (await manager.ok('get', '/cash-counts')).items.find((x: any) => x.name.startsWith('loan_officer')); assert.ok(row.expected >= 10_000);
  const body = { officerId: row.id, day: T, counted: row.expected - 100 }; await manager.fails('EXPLAIN_DIFFERENCE', manager.post('/cash-counts', body)); assert.equal((await manager.ok('post', '/cash-counts', { ...body, note: 'Short' })).difference, -100);
  await pay(manager, id, 500); const mine = (await admin.ok('get', '/cash-counts')).items.find((x: any) => x.name.startsWith('manager')); await manager.fails('COUNT_OWN_CASH', manager.post('/cash-counts', { ...body, officerId: mine.id })); await officer.fails('FORBIDDEN', officer.get('/cash-counts')); await other.fails('NOT_FOUND', other.post('/cash-counts', body));
});
test('two-step sign-in: codes work once, recovery codes too, and secrets never leak', async () => {
  await admin.ok('post', '/users', { email: 'two@t.lk', firstName: 'T', lastName: 'T', role: 'admin', password: PW }); await h.db.execute(sql`update users set must_change_password = false where email = 'two@t.lk'`);
  const s = await signIn('two@t.lk'), { secret } = await s.ok('post', '/auth/two-step/start'), now = currentStep(); await s.fails('WRONG_CODE', s.post('/auth/two-step/enable', { code: '000000' }));
  const { codes } = await s.ok('post', '/auth/two-step/enable', { code: codeAt(secret, now) }), login = (code?: string) => new Session().post('/auth/login', { email: 'two@t.lk', password: PW, ...(code ? { code } : {}) });
  await s.fails('CODE_REQUIRED', login()); await s.fails('WRONG_CODE', login(codeAt(secret, now))); assert.equal((await login(codeAt(secret, now + 1))).status, 200); await s.fails('WRONG_CODE', login(codeAt(secret, now + 1)));
  const both = await Promise.all([login(codes[0]), login(codes[0].toLowerCase())]); assert.equal(both.filter((r) => r.status === 200).length, 1); assert.ok(!JSON.stringify([await admin.ok('get', '/users'), await s.ok('get', '/auth/me')]).includes(secret));
  const id = (await admin.ok('get', '/users')).find((u: any) => u.email === 'two@t.lk').id; await admin.ok('post', `/users/${id}/reset-two-step`); assert.equal((await s.get('/auth/me')).status, 401); assert.equal((await admin.ok('get', '/users')).find((u: any) => u.id === id).twoStep, false);
});
test('a person can be given everything held about them', async () => {
  const id = await activeLoan(), { clientId } = await officer.ok('get', `/loans/${id}`); await pay(officer, id, 1000); await officer.fails('FORBIDDEN', officer.get(`/clients/${clientId}/data`)); const d = await manager.ok('get', `/clients/${clientId}/data`);
  assert.equal(d.loans.length, 1); assert.equal(d.payments.length, 1); assert.ok(!JSON.stringify(d).includes('nicKey')); assert.equal((await other.get(`/clients/${clientId}/data`)).status, 404);
});
test('text messages: right language, once each, retried, and never to someone who opted out', async () => {
  const got: URLSearchParams[] = []; let fail = true;
  const srv = createServer((q, r) => { let b = ''; q.on('data', (c) => (b += c)); q.on('end', () => { got.push(new URLSearchParams(b)); r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(fail ? { status: 'error', message: 'No credit' } : { status: 'success' })); }); }); await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  Object.assign(config, { smsProvider: 'notify_lk', smsUserId: '1', smsApiKey: 'k', smsSenderId: 'S' }); process.env.SMS_TEST_URL = `http://127.0.0.1:${(srv.address() as any).port}`;
  try {
    const mk = async (extra: object) => { const { id } = (await applyFor(await newClient(extra))).body; await manager.ok('post', `/loans/${id}/approve`); await accountant.ok('put', `/loans/${id}/dates`, { plannedDisbursementOn: T, firstRepaymentOn: addDays(T, 1) }); await accountant.ok('post', `/loans/${id}/disburse`, { disbursedOn: T, firstRepaymentOn: addDays(T, 1), method: 'cash', agreementSigned: true }); return id; };
    const id = await mk({ language: 'si', phone: '0777654321' }); await mk({ smsOptIn: false }); await pay(officer, id, 5_050, `sms-key-${id}`); await pay(officer, id, 5_050, `sms-key-${id}`); await queueReminders(h.db); await queueReminders(h.db);
    const list = () => manager.ok('get', '/messages').then((r) => r.items.filter((m: any) => m.phone === '0777654321')); assert.deepEqual((await list()).map((m: any) => m.kind).sort(), ['due_soon', 'paid_out', 'receipt']); assert.equal((await manager.ok('get', '/messages')).total, 3);
    await sendQueued(h.db); assert.ok((await list()).every((m: any) => m.status === 'queued' && m.error === 'No credit')); fail = false; got.length = 0; await h.db.execute(sql`update messages_out set next_try_at = now()`); await Promise.all([sendQueued(h.db), sendQueued(h.db)]);
    assert.equal(got.length, 3); assert.equal(got[0].get('to'), '94777654321'); assert.equal(got[0].get('type'), 'unicode'); assert.ok(got.some((g) => g.get('message')!.includes('රු. 50.50'))); assert.ok((await list()).every((m: any) => m.status === 'sent')); assert.equal((await other.ok('get', '/messages')).total, 0);
  } finally { Object.assign(config, { smsProvider: '' }); srv.close(); }
});

// ---------------------------------------------------------------- brought back from the old system
test('a rate agreed for one loan is used, shown beside the usual one, and still capped', async () => {
  const c = await newClient(), body = { type: 'individual', clientId: c, productId: product, principal: 1_200_000, ...MONTH, plannedDisbursementOn: T, firstRepaymentOn: addMonths(T, 1) };
  await officer.fails('INTEREST_ABOVE_PRINCIPAL', officer.post('/loans', { ...body, rateBps: 10_100 }));
  await officer.fails('VALIDATION', officer.post('/loans', { ...body, rateBps: -1 }));
  const l = await officer.ok('get', `/loans/${(await officer.ok('post', '/loans', { ...body, rateBps: 900 })).id}`);
  assert.deepEqual([l.rateBps, l.standardRateBps, l.totalInterest], [900, 1200, 108_000]);
  const usual = await officer.ok('get', `/loans/${(await applyFor(await newClient())).body.id}`); assert.deepEqual([usual.rateBps, usual.standardRateBps], [1200, 1200]);
  await manager.ok('post', `/loans/${l.id}/approve`); await accountant.ok('post', `/loans/${l.id}/disburse`, { disbursedOn: T, firstRepaymentOn: addMonths(T, 1), method: 'cash', agreementSigned: true });
  assert.equal((await officer.ok('get', `/loans/${l.id}`)).outstanding, 1_308_000); await balanced();
});
const newCentre = async (code: string, extra = {}) => { const [o] = await manager.ok('get', '/users/officers'); return manager.ok('post', '/centres', { code, name: `Centre ${code}`, branchId: branchA, officerId: o.id, meetingDay: 'monday', meetingTime: '10:00', ...extra }); };
test('a suspended centre takes no new members or loans but keeps collecting', async () => {
  const c = await newCentre('SUS'), who = await newClient({ centreId: c.id }), id = (await applyFor(who)).body.id;
  await manager.ok('post', `/loans/${id}/approve`); await accountant.ok('post', `/loans/${id}/disburse`, { disbursedOn: T, firstRepaymentOn: addMonths(T, 1), method: 'cash', agreementSigned: true });
  const waiting = (await applyFor(await newClient({ centreId: c.id }))).body.id; await manager.ok('post', `/loans/${waiting}/approve`);
  const { id: _i, createdAt: _c, ...row } = c; await manager.ok('put', `/centres/${c.id}`, { ...row, suspended: true });
  await officer.fails('CENTRE_SUSPENDED', officer.post('/clients', { nic: `1990550${++serial}00`, firstName: 'N', lastName: 'N', phone: '0711234567', gender: 'female', branchId: branchA, centreId: c.id }));
  await officer.fails('CENTRE_SUSPENDED', officer.post(`/centres/${c.id}/members`, { clientId: await newClient() }));
  await accountant.fails('CENTRE_SUSPENDED', accountant.post(`/loans/${waiting}/disburse`, { disbursedOn: T, firstRepaymentOn: addMonths(T, 1), method: 'cash', agreementSigned: true }));
  assert.equal((await pay(officer, id, 100_000)).status, 201); await officer.ok('post', '/meetings', { centreId: c.id, heldOn: T, startTime: '10:00' });
  const seen = await officer.ok('get', `/centres/${c.id}`); assert.deepEqual([seen.disbursed, seen.collectedEver, seen.collected], [1_200_000, 100_000, 100_000]);
});
test('backup officer: from the same branch, and somebody else', async () => {
  const list = await manager.ok('get', '/users/officers'), [a, b] = list;
  await manager.fails('SAME_OFFICER', manager.post('/centres', { code: 'BK', name: 'BK', branchId: branchA, officerId: a.id, backupOfficerId: a.id, meetingDay: 'monday', meetingTime: '10:00' }));
  const foreign = (await admin.ok('get', '/users/officers')).find((o: any) => o.branchId === branchB); await admin.fails('OFFICER_WRONG_BRANCH', admin.post('/centres', { code: 'BK', name: 'BK', branchId: branchA, backupOfficerId: foreign.id, meetingDay: 'monday', meetingTime: '10:00' }));
  const c = await newCentre('BK', { officerId: a.id, backupOfficerId: b.id, description: 'Near the school', meetingMinutes: 90 }), seen = await manager.ok('get', `/centres/${c.id}`); assert.deepEqual([seen.backupOfficerName, seen.description, seen.meetingMinutes], [b.name, 'Near the school', 90]);
  assert.ok((await admin.ok('get', '/users')).find((u: any) => u.id === a.id).centres.includes('Centre BK'));
});
test('a group forms with its first members and may borrow once it has three', async () => {
  const c = await newCentre('GF'), who = await Promise.all([0, 0, 0, 0].map(() => newClient({ centreId: c.id })));
  const g = await officer.ok('post', '/groups', { name: 'Forming', centreId: c.id, memberIds: who.slice(0, 1), meetingDay: 'friday', meetingTime: '16:00', venue: 'Leader’s home', description: 'New' }); assert.equal(g.status, 'forming');
  await officer.fails('GROUP_NOT_ACTIVE', officer.post('/loans', { type: 'group', groupId: g.id, productId: product, principal: 300_000, ...MONTH, plannedDisbursementOn: T, firstRepaymentOn: addMonths(T, 1), allocations: [{ clientId: who[0], amount: 300_000 }] }));
  const form = { name: 'Forming', leaderId: who[0], maxMembers: 3, venue: 'Hall' }; await officer.fails('GROUP_TOO_SMALL', officer.put(`/groups/${g.id}`, { ...form, status: 'active' }));
  await officer.fails('GROUP_FULL', officer.post(`/groups/${g.id}/members`, { clientIds: who }).then(async () => { await officer.ok('put', `/groups/${g.id}`, { ...form, status: 'forming' }); return officer.post(`/groups/${g.id}/members`, { clientIds: who.slice(1) }); }));
  await officer.ok('post', `/groups/${g.id}/members`, { clientIds: who.slice(1, 3) });
  const now = await officer.ok('get', `/groups/${g.id}`); assert.deepEqual([now.status, now.memberList.length, now.venue, now.memberList[0].joinedOn, now.loansIssued], ['active', 3, 'Hall', T, 0]);
  await officer.fails('GROUP_TOO_SMALL', officer.del(`/groups/${g.id}/members/${who[1]}`)); const l = await officer.ok('get', '/groups'); assert.ok(l.summary.active >= 1 && l.summary.members >= 3);
});
test('meetings: arrival times are kept, and attendance can be put right without touching money', async () => {
  const c = await newCentre('MT'), [x, y] = [await newClient({ centreId: c.id }), await newClient({ centreId: c.id })], [o] = await manager.ok('get', '/users/officers');
  await officer.fails('VALIDATION', officer.post('/meetings', { centreId: c.id, heldOn: T, startTime: '10:00', endTime: '09:00' }));
  const m = await officer.ok('post', '/meetings', { centreId: c.id, heldOn: T, startTime: '10:00', endTime: '11:30', venue: 'Temple hall', officerId: o.id }); assert.equal((await officer.ok('get', `/meetings/${m.id}`)).venue, 'Temple hall');
  await officer.fails('MEETING_LOCKED', officer.put(`/meetings/${m.id}/attendance`, { attendance: [] }));
  await officer.ok('post', `/meetings/${m.id}/complete`, { attendance: [{ clientId: x, status: 'late', arrivedAt: '10:20' }, { clientId: y, status: 'absent', arrivedAt: '10:10', note: 'Ill' }], collections: [], issues: 'No chairs' });
  let seen = await officer.ok('get', `/meetings/${m.id}`); const at = (id: number) => seen.attendance.find((a: any) => a.id === id); assert.deepEqual([at(x).arrivedAt, at(y).arrivedAt, at(y).note, seen.endTime], ['10:20', null, 'Ill', '11:30']);
  await officer.fails('ATTENDEE_NOT_MEMBER', officer.put(`/meetings/${m.id}/attendance`, { attendance: [{ clientId: await newClient(), status: 'present' }] })); await other.fails('NOT_FOUND', other.put(`/meetings/${m.id}/attendance`, { attendance: [] }));
  await officer.ok('put', `/meetings/${m.id}/attendance`, { attendance: [{ clientId: y, status: 'present', arrivedAt: '10:05' }], notes: 'Came late', issues: 'No chairs' });
  seen = await officer.ok('get', `/meetings/${m.id}`); assert.deepEqual([at(y).status, at(x).status, seen.notes], ['present', 'late', 'Came late']);
  assert.ok((await admin.ok('get', '/audit?entity=meeting')).items.some((a: any) => a.action === 'correct'));
  const rep = await officer.ok('get', `/meetings/report?centreId=${c.id}&every=week`); assert.deepEqual([rep.meetings, rep.issues[0].issues, rep.periods.length, rep.centres[0].meetings], [1, 'No chairs', 1, 1]); await officer.fails('VALIDATION', officer.get('/meetings/report?every=day'));
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]), up = new FormData(); up.append('file', new Blob([png]), 'm.png'); await field.ok('post', `/documents?meetingId=${m.id}&kind=photo`, up);
  assert.equal((await officer.ok('get', `/documents?meetingId=${m.id}`)).length, 1); await other.fails('NOT_FOUND', other.get(`/documents?meetingId=${m.id}`));
});
test('meeting trends compare the later half with the earlier half', async () => {
  const c = await newCentre('TR'), who = await newClient({ centreId: c.id }), id = (await applyFor(who)).body.id; await manager.ok('post', `/loans/${id}/approve`);
  await h.db.execute(sql`update loans set approved_on = ${addDays(T, -60)}, first_repayment_on = ${addDays(T, -50)} where id = ${id}`); await accountant.ok('post', `/loans/${id}/disburse`, { disbursedOn: addDays(T, -60), firstRepaymentOn: addDays(T, -50), method: 'cash', agreementSigned: true });
  for (const [ago, amount, came] of [[28, 10_000, 'present'], [21, 10_000, 'present'], [14, 20_000, 'present'], [7, 20_000, 'absent']] as const) { const m = await manager.ok('post', '/meetings', { centreId: c.id, heldOn: addDays(T, -ago), startTime: '10:00' }); await manager.ok('post', `/meetings/${m.id}/complete`, { attendance: [{ clientId: who, status: came }], collections: [{ loanId: id, amount }] }); }
  const r = await manager.ok('get', `/meetings/report?centreId=${c.id}&below=80`); assert.deepEqual([r.collectedTrend, r.attendanceTrend, r.collected, r.averagePerMember, r.oftenAbsent.length], [{ pct: 100, way: 'up' }, { pct: -50, way: 'down' }, 60_000, 20_000, 1]);
  assert.equal((await manager.ok('get', `/meetings/report?centreId=${c.id}&below=50`)).oftenAbsent.length, 0);
  assert.deepEqual((await manager.ok('get', `/meetings?centreId=${c.id}`)).summary, { scheduled: 0, completed: 4, cancelled: 0, collected: 60_000 });
});
test('risk bands, PAR 7 and list totals agree with each other', async () => {
  await activeLoan(24); // first installment 17 days late
  const [risk, par, late, list, mine] = [await manager.ok('get', '/reports/risk'), await manager.ok('get', '/reports/par'), await manager.ok('get', '/reports/arrears'), await manager.ok('get', '/loans'), await officer.ok('get', '/reports/mine')];
  assert.equal(risk.total, par.total); assert.ok(par.par1 >= par.par7 && par.par7 > par.par30); assert.ok(Math.abs(risk.bands.reduce((n: number, b: any) => n + b.share, 0) - 100) < 1e-6);
  assert.equal(risk.bands.reduce((n: number, b: any) => n + b.loans, 0), list.summary.active); assert.equal(late.items.length, list.summary.late); assert.ok(late.items.every((x: any) => x.risk === (x.daysOverdue < 7 ? 'low' : x.daysOverdue < 30 ? 'medium' : x.daysOverdue < 90 ? 'high' : 'critical'))); assert.ok(Math.abs(late.par30 - par.par30) < 1e-9);
  assert.ok(risk.worst.every((x: any) => x.daysOverdue >= 30)); assert.ok(list.items.some((l: any) => l.nextDueOn && l.productName)); assert.ok(mine.loans > 0 && mine.collected > 0);
  assert.equal((await field.get('/reports/risk')).status, 403); assert.equal((await officer.ok('get', '/branches/towns')).kurunegala.length > 0, true);
});

test('the head office sheet as clients really keep it: zero formulas, changing loan sizes, totals below, several months', async () => {
  const wb = new Workbook(), head = (small: string) => ['NO', 'Centre code', 'Centre Name', 'EX NAME', 'Opening Blc', 'Closing Blc', small, '20000 25000 30000', 'With Interest', 'Excess Collection', 'Collection Total', ...Array.from({ length: 31 }, (_, i) => i + 1)];
  const line = (code: string, name: string, officer: string, open: number, close: number, small: number, large: number, collected: number, days: Record<number, number>) => [1, code, name, officer, open, { formula: 'E2', result: close }, small, large, { formula: 'G2', result: small * 1.32 + large * 1.323 }, null, { formula: 'SUM(L2:AP2)', result: collected }, ...Array.from({ length: 31 }, (_, i) => days[i + 1] ?? null)];
  const a = wb.addWorksheet('MAY-2023'); a.addRow(head('10000 15000')); a.addRow(line('RW/1', 'River', 'SAMAN', 10_000, 31_660, 0, 20_000, 4800, { 2: 1200, 9: 1200, 16: 1200, 23: 1200 })); a.addRow(line('RW/2 ', 'Quiet', '', 0, 0, 0, 0, 0, {})); a.addRow(line('RW/3', 'Wrong', '', 500, 500, 0, 0, 100, { 3: 100 }));
  a.addRow(['', '', '', '', 10_500, { formula: 'SUM(F2:F4)', result: 32_160 }, '', '', '', '', 4900]); a.addRow(['', '', '', '', 999]);
  const b = wb.addWorksheet('OCT-2023'); b.addRow(head('10000/15000/35000')); b.addRow(line('RW/1', 'River', 'SAMAN', 0, 52_800, 40_000, 0, 0, {}));
  const buf = await wb.xlsx.writeBuffer(), form = () => { const f = new FormData(); f.append('file', new Blob([buf as ArrayBuffer]), 'p.xlsx'); return f; }, url = `/imports/portfolio?branchId=${branchA}&reportOn=`;
  const p = await admin.ok('post', `${url}2023-05-31`, form());
  assert.deepEqual([p.created, p.failed, p.skipped, p.warned, p.sheetTotalAgrees, p.absent, p.sheets, p.days, p.noOfficer], [3, 0, 2, 1, true, ['write off outstanding', 'writeoff loan'], ['MAY-2023', 'OCT-2023'], { found: 1, unclear: 2 }, { rows: 2, owed: 50_000 }]);
  assert.equal(p.lines[2].warning, 'BALANCE_DIFFERS'); await admin.ok('post', `${url}2023-05-31&commit=true`, form()); await admin.ok('post', `${url}2023-10-31&sheet=OCT-2023&commit=true`, form());
  const id = (await admin.ok('get', '/centres?q=RW/1')).items[0].id, c = await admin.ok('get', `/centres/${id}`); assert.deepEqual([c.meetingDay, c.snapshot.reportOn, c.snapshot.disbursedSmall, c.snapshot.closingBalance], ['tuesday', '2023-10-31', 4_000_000, 5_280_000]);
  assert.equal((await admin.ok('get', '/centres?q=RW/2')).items[0].code, 'RW/2'); await admin.fails('FILE_UNREADABLE', admin.post(`${url}2023-10-31&sheet=NOPE`, form()));
});

test('daily loans, exact installment counts and whole-loan rates go from product to closed loan', async () => {
  const p = { name: 'Fixed 24', minAmount: 100_000, maxAmount: 10_000_000, rateBps: 3200, rateBasis: 'loan', interestType: 'flat', termMonths: 1, termCount: 24, frequency: 'weekly' };
  await admin.fails('VALIDATION', admin.post('/loan-products', { ...p, interestType: 'reducing_balance' })); await admin.fails('VALIDATION', admin.post('/loan-products', { ...p, termCount: null, termMonths: 120, frequency: 'daily' })); await admin.fails('VALIDATION', admin.post('/loan-products', { ...p, rateBps: 10_100 }));
  const made = await admin.ok('post', '/loan-products', p); assert.equal(made.termMonths, 6);
  const apply = async (extra = {}) => officer.ok('get', `/loans/${(await officer.ok('post', '/loans', { type: 'individual', clientId: await newClient(), productId: made.id, principal: 1_000_000, ...MONTH, plannedDisbursementOn: T, firstRepaymentOn: addDays(T, 7), ...extra })).id}`);
  const usual = await apply(); assert.deepEqual([usual.schedule.length, usual.totalInterest, usual.schedule[0].principal + usual.schedule[0].interest, usual.rateBasis], [24, 320_000, 55_000, 'loan']);
  const months = await apply({ termMonths: 3 }); assert.deepEqual([months.termCount, months.schedule.length, months.totalInterest], [null, 13, 320_000]);
  let sunday = addDays(T, 1); while (new Date(`${sunday}T00:00:00Z`).getUTCDay()) sunday = addDays(sunday, 1);
  const d = await apply({ frequency: 'daily', termCount: 60, rateBps: 3230, firstRepaymentOn: sunday }); assert.deepEqual([d.firstRepaymentOn, d.schedule.length, d.totalInterest, d.dailyDays], [addDays(sunday, 1), 60, 323_000, 6]); assert.ok(d.schedule.every((s: any) => new Date(`${s.dueOn}T00:00:00Z`).getUTCDay() !== 0));
  await manager.ok('post', `/loans/${d.id}/approve`); await accountant.ok('post', `/loans/${d.id}/disburse`, { disbursedOn: T, firstRepaymentOn: d.firstRepaymentOn, method: 'cash', agreementSigned: true });
  assert.equal((await pay(officer, d.id, 1_323_000)).body.closed, true); await balanced();
  const v = await officer.ok('post', '/loans/preview', { principal: 2_000_000, rateBps: 3230, rateBasis: 'loan', termMonths: 1, termCount: 20, frequency: 'daily', interestType: 'flat', firstRepaymentOn: '2026-01-05' }); assert.deepEqual([v.schedule.length, v.totalInterest, v.monthly], [20, 646_000, 2_646_000]);
});
