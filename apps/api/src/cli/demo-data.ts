import { count, eq } from 'drizzle-orm';
import { hashPassword, type Me } from '../common/auth';
import type { Db } from '../db/client';
import { accounts, branches, centres, clients, groupMembers, groups, installments, journalLines, journals, loans, meetings, products, users } from '../db/schema';
import { addDays, addMonths, today, weekday } from '../domain/dates';
import { parseNic } from '../domain/nic';
import { LoansService } from '../modules/loans';
import { MeetingsController } from '../modules/meetings';
import { ClientsController } from '../modules/people';

/** Known to everyone who has the source, so a copy on the internet sets its own. */
export const DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'Demo12345678';
const R = 100;

/** Fills an empty database with invented people and loans, created through the same services the app uses. */
export async function seedDemo(db: Db, log: (s: string) => void = () => {}) {
  const [{ n }] = await db.select({ n: count() }).from(users);
  if (n) throw new Error('The database already has users; demo data is only for an empty database.');
  let seed = 20261;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
  const t = today(), passwordHash = await hashPassword(DEMO_PASSWORD);

  const [kur, jaf] = await db.insert(branches).values([
    { code: 'KUR', name: 'Kurunegala', province: 'north_western', district: 'kurunegala', city: 'Kurunegala', managerName: 'Sunethra Bandara', phone: '0370000001', address: '12 Sample Road, Kurunegala' },
    { code: 'JAF', name: 'Jaffna', province: 'northern', district: 'jaffna', city: 'Jaffna', managerName: 'Kavitha Sivakumar', phone: '0210000001', address: '34 Sample Street, Jaffna' },
  ]).returning();
  const staff = await db.insert(users).values([
    { email: 'admin@demo.lk', firstName: 'Ashan', lastName: 'Admin', role: 'admin' as const },
    { email: 'accounts@demo.lk', firstName: 'Fathima', lastName: 'Rizwan', role: 'accountant' as const },
    { email: 'manager@demo.lk', firstName: 'Sunethra', lastName: 'Bandara', role: 'manager' as const, branchId: kur.id, language: 'si' as const },
    { email: 'manager.jaffna@demo.lk', firstName: 'Kavitha', lastName: 'Sivakumar', role: 'manager' as const, branchId: jaf.id, language: 'ta' as const },
    { email: 'officer@demo.lk', firstName: 'Nuwan', lastName: 'Herath', role: 'loan_officer' as const, branchId: kur.id },
    { email: 'officer2@demo.lk', firstName: 'Dilini', lastName: 'Jayasuriya', role: 'loan_officer' as const, branchId: kur.id, language: 'si' as const },
    { email: 'officer.jaffna@demo.lk', firstName: 'Pradeep', lastName: 'Nadarajah', role: 'loan_officer' as const, branchId: jaf.id, language: 'ta' as const },
    { email: 'field@demo.lk', firstName: 'Ruwan', lastName: 'Kumara', role: 'field_officer' as const, branchId: kur.id, language: 'si' as const },
  ].map((u, i) => ({ ...u, passwordHash, mustChangePassword: false, employeeId: `E${101 + i}` }))).returning();
  const me = (email: string): Me => staff.find((s) => s.email === email)! as unknown as Me;
  const admin = me('admin@demo.lk'), accountant = me('accounts@demo.lk');

  const accts = await db.select().from(accounts);
  const acct = (k: string) => accts.find((a) => a.key === k)!.id;
  await db.transaction(async (tx) => {
    const [j] = await tx.insert(journals).values({ postedOn: addMonths(t, -9), description: 'Opening capital', kind: 'manual', createdBy: accountant.id }).returning();
    await tx.insert(journalLines).values([{ journalId: j.id, accountId: acct('cash'), debit: 6_000_000 * R }, { journalId: j.id, accountId: acct('bank'), debit: 4_000_000 * R }, { journalId: j.id, accountId: acct('capital'), credit: 10_000_000 * R }]);
  });

  const prods = await db.insert(products).values([
    { name: 'Micro Business Loan', description: 'Working capital for small shops and home businesses', minAmount: 5000 * R, maxAmount: 100_000 * R, rateBps: 1800, interestType: 'reducing_balance' as const, termMonths: 12, frequency: 'weekly' as const, processingFeeBps: 200, allowsGroupLending: true,
      tiers: [{ minAmount: 5000 * R, maxAmount: 25_000 * R, rateBps: 1500 }, { minAmount: 25_000 * R + 1, maxAmount: 50_000 * R, rateBps: 1650 }, { minAmount: 50_000 * R + 1, maxAmount: 100_000 * R, rateBps: 1800 }] },
    { name: 'Agricultural Loan', description: 'Seasonal loan for farmers', minAmount: 10_000 * R, maxAmount: 200_000 * R, rateBps: 1200, interestType: 'flat' as const, termMonths: 18, frequency: 'monthly' as const, processingFeeBps: 150, lateFeeFixed: 100 * R, lateFeeBps: 200, graceDays: 7, allowsGroupLending: true,
      tiers: [{ minAmount: 10_000 * R, maxAmount: 50_000 * R, rateBps: 1000 }, { minAmount: 50_000 * R + 1, maxAmount: 100_000 * R, rateBps: 1100 }, { minAmount: 100_000 * R + 1, maxAmount: 200_000 * R, rateBps: 1200 }] },
    { name: 'Women Empowerment Loan', description: 'Lower rates for women running a business', minAmount: 3000 * R, maxAmount: 75_000 * R, rateBps: 1400, interestType: 'reducing_balance' as const, termMonths: 24, frequency: 'biweekly' as const, processingFeeBps: 100, insuranceFeeBps: 50, allowsGroupLending: true,
      tiers: [{ minAmount: 3000 * R, maxAmount: 15_000 * R, rateBps: 1200 }, { minAmount: 15_000 * R + 1, maxAmount: 35_000 * R, rateBps: 1300 }, { minAmount: 35_000 * R + 1, maxAmount: 75_000 * R, rateBps: 1400 }] },
    { name: 'Emergency Loan', description: 'Small loan paid out quickly', minAmount: 1000 * R, maxAmount: 25_000 * R, rateBps: 2000, interestType: 'flat' as const, termMonths: 6, frequency: 'weekly' as const, processingFeeBps: 300, allowsGroupLending: false, tiers: [] },
    { name: 'Weekly Loan, 24 weeks', description: 'One fixed charge for the whole loan', minAmount: 10_000 * R, maxAmount: 50_000 * R, rateBps: 3200, rateBasis: 'loan' as const, interestType: 'flat' as const, termMonths: 6, termCount: 24, frequency: 'weekly' as const, allowsGroupLending: true, tiers: [] },
    { name: 'Daily Shop Loan', description: 'Small amounts collected every day but Sunday', minAmount: 5000 * R, maxAmount: 50_000 * R, rateBps: 300, rateBasis: 'month' as const, interestType: 'flat' as const, termMonths: 2, termCount: 60, frequency: 'daily' as const, allowsGroupLending: false, tiers: [] },
  ]).returning();

  // The first centre in each branch meets today, so there is always a collection sheet to try.
  const dayOf = (offset: number) => weekday(addDays(t, offset)) as (typeof centres.$inferInsert)['meetingDay'];
  const centreRows = await db.insert(centres).values([
    { code: 'KUR-01', name: 'Mallawapitiya', branchId: kur.id, officerId: me('officer@demo.lk').id, backupOfficerId: me('field@demo.lk').id, description: 'Mostly tailors and shop keepers near the main road', meetingDay: dayOf(0), meetingTime: '09:30', venue: 'Community hall', latitude: 7.4705, longitude: 80.3886 },
    { code: 'KUR-02', name: 'Wariyapola', branchId: kur.id, officerId: me('officer2@demo.lk').id, backupOfficerId: me('officer@demo.lk').id, meetingDay: dayOf(1), meetingTime: '10:00', venue: 'Rural development society', latitude: 7.6286, longitude: 80.2369 },
    { code: 'KUR-03', name: 'Ibbagamuwa', branchId: kur.id, officerId: me('officer@demo.lk').id, meetingDay: dayOf(3), meetingTime: '14:00', venue: 'Temple hall' },
    { code: 'JAF-01', name: 'Nallur', branchId: jaf.id, officerId: me('officer.jaffna@demo.lk').id, meetingDay: dayOf(0), meetingTime: '10:30', venue: 'Women’s society office', latitude: 9.6743, longitude: 80.0297 },
    { code: 'JAF-02', name: 'Chavakachcheri', branchId: jaf.id, officerId: me('officer.jaffna@demo.lk').id, meetingDay: dayOf(2), meetingTime: '15:00', venue: 'Library hall' },
  ]).returning();

  const si = { f: ['Kumari', 'Nirosha', 'Chandani', 'Malini', 'Sriyani', 'Anoma', 'Dilrukshi', 'Pushpa', 'Renuka', 'Samanthi', 'Iresha', 'Thushari'], m: ['Sunil', 'Ajith', 'Gamini', 'Lalith'], l: ['Perera', 'Rathnayake', 'Dissanayake', 'Wijesinghe', 'Gunawardena', 'Ekanayake', 'Senanayake', 'Fernando'] };
  const ta = { f: ['Meena', 'Vasanthi', 'Sumathi', 'Thilaga', 'Rajani', 'Selvi', 'Kamala', 'Yalini'], m: ['Suresh', 'Ravi', 'Kannan'], l: ['Rajendran', 'Selvanayagam', 'Kandiah', 'Thevarajah', 'Balasingam', 'Yogeswaran'] };
  const jobs = ['Tailoring', 'Grocery shop', 'Paddy farming', 'Poultry', 'Food stall', 'Fishing', 'Handloom', 'Dressmaking'];
  const people = new ClientsController(db), members = new Map<number, number[]>();
  let nic = 1;
  for (const c of centreRows) {
    const pool = c.branchId === kur.id ? si : ta, list: number[] = [];
    for (let i = 0; i < 10; i++) {
      const female = rnd() < 0.82, doy = 1 + Math.floor(rnd() * 365) + (female ? 500 : 0);
      const number = `19${65 + Math.floor(rnd() * 34)}${String(doy).padStart(3, '0')}${String(nic++).padStart(4, '0')}0`;
      const r = await people.create(admin, { nic: number, firstName: pick(female ? pool.f : pool.m), lastName: pick(pool.l), phone: `0700${String(100000 + nic * 37)}`, email: null, gender: female ? 'female' : 'male', birthDate: parseNic(number)!.birthDate, address: `${1 + Math.floor(rnd() * 200)} ${c.name}`, city: c.name, district: c.branchId === kur.id ? 'kurunegala' : 'jaffna', occupation: pick(jobs), monthlyIncome: (30 + Math.floor(rnd() * 60)) * 1000 * R, language: c.branchId === kur.id ? 'si' : 'ta', branchId: c.branchId, centreId: c.id, status: 'active' } as any);
      list.push(r.id);
    }
    members.set(c.id, list);
  }
  const groupRows: (typeof groups.$inferSelect)[] = [];
  for (const [i, c] of centreRows.entries()) {
    const ids = members.get(c.id)!.slice(0, 5);
    const [g] = await db.insert(groups).values({ code: `GR-D${i + 1}`, name: ['Shakthi', 'Diriya', 'Nena', 'Thendral', 'Uthayam'][i], centreId: c.id, leaderId: ids[0], maxMembers: 5, formedOn: addMonths(t, -8) }).returning();
    await db.insert(groupMembers).values(ids.map((clientId) => ({ groupId: g.id, clientId, joinedOn: addMonths(t, -8) })));
    groupRows.push(g);
  }
  // A group still looking for its third member.
  const [soon] = await db.insert(groups).values({ code: 'GR-D9', name: 'Nawa Maga', centreId: centreRows[0].id, leaderId: members.get(centreRows[0].id)![8], maxMembers: 5, status: 'forming', formedOn: addDays(t, -10) }).returning();
  await db.insert(groupMembers).values([8, 9].map((i) => ({ groupId: soon.id, clientId: members.get(centreRows[0].id)![i], joinedOn: addDays(t, -10) })));

  const svc = new LoansService(db);
  svc.limitBackdating = false;
  const officerFor = (c: (typeof centreRows)[number]) => staff.find((s) => s.id === c.officerId)! as unknown as Me;
  const managerFor = (c: (typeof centreRows)[number]) => (c.branchId === kur.id ? me('manager@demo.lk') : me('manager.jaffna@demo.lk'));
  type Made = { id: number; centre: (typeof centreRows)[number]; behaviour: 'good' | 'slow' | 'stopped' };
  const made: Made[] = [];
  const lend = async (c: (typeof centreRows)[number], product: (typeof prods)[number], amount: number, weeksAgo: number, who: { clientId?: number; group?: (typeof groupRows)[number] }, behaviour: Made['behaviour']) => {
    // Disbursed on the centre's meeting day; repayments then fall on meeting days too.
    let on = addDays(t, -7 * weeksAgo); while (weekday(on) !== c.meetingDay) on = addDays(on, 1);
    if (on > t) on = addDays(on, -7);
    const first = product.frequency === 'monthly' ? addMonths(on, 1) : addDays(on, { daily: 1, weekly: 7, biweekly: 14 }[product.frequency]);
    const allocations = who.group ? members.get(c.id)!.slice(0, 5).map((clientId) => ({ clientId, amount: amount / 5, purpose: null })) : [];
    const l = await svc.create(officerFor(c), { type: who.group ? 'group' : 'individual', clientId: who.clientId, groupId: who.group?.id, productId: product.id, principal: amount, plannedDisbursementOn: on, firstRepaymentOn: first, purpose: pick(['Buy stock', 'Sewing machine', 'Seeds and fertiliser', 'Shop repairs', 'School expenses']), collateral: null, allocations, income: who.group ? 400_000 * R : 85_000 * R, expenses: who.group ? 210_000 * R : 42_000 * R, otherPayments: 0 }, addDays(on, -4));
    await svc.decide(managerFor(c), l.id, true, null, addDays(on, -2));
    await svc.disburse(accountant, l.id, { disbursedOn: on, firstRepaymentOn: first, method: pick(['cash', 'bank_transfer'] as const), agreementSigned: true });
    made.push({ id: l.id, centre: c, behaviour });
  };
  const [micro, agri, women, emergency] = prods;
  for (const [ci, c] of centreRows.entries()) {
    const ids = members.get(c.id)!;
    await lend(c, micro, 75_000 * R, 14 + ci, { group: groupRows[ci] }, 'good');
    await lend(c, emergency, 15_000 * R, 28, { clientId: ids[0] }, 'good');
    await lend(c, women, pick([20, 30, 45]) * 1000 * R, 20 + ci, { clientId: ids[5] }, 'good');
    await lend(c, micro, pick([15, 30, 60]) * 1000 * R, 10 + ci, { clientId: ids[6] }, ci % 2 ? 'slow' : 'good');
    await lend(c, agri, pick([40, 80]) * 1000 * R, 30, { clientId: ids[7] }, ci === 1 ? 'stopped' : ci === 3 ? 'slow' : 'good');
    await lend(c, micro, 20_000 * R, 5, { clientId: ids[8] }, 'good');
    if (ci === 2 || ci === 4) await lend(c, women, 25_000 * R, 24, { clientId: ids[9] }, 'stopped');
  }
  log(`${made.length} loans disbursed, recording repayments…`);

  // Repayments up to four weeks ago are single receipts; the last four weeks go through centre meetings.
  const recent = addDays(t, -28);
  for (const m of made) {
    const plan = await db.select().from(installments).where(eq(installments.loanId, m.id)).orderBy(installments.number);
    const stopAfter = m.behaviour === 'stopped' ? 2 + Math.floor(rnd() * 3) : Infinity;
    for (const [i, p] of plan.entries()) {
      if (p.dueOn >= recent || i >= stopAfter) break;
      if (m.behaviour === 'slow' && i > 1 && p.dueOn > addDays(t, -50)) break;
      await svc.repay(officerFor(m.centre), { loanId: m.id, amount: p.principal + p.interest, paidOn: rnd() < 0.85 ? p.dueOn : addDays(p.dueOn, 1 + Math.floor(rnd() * 4)), method: rnd() < 0.8 ? 'cash' : pick(['bank_transfer', 'mobile_money'] as const), reference: null, notes: null, idempotencyKey: `demo-${m.id}-${p.number}` });
    }
  }
  const meetingApi = new MeetingsController(db, svc);
  for (const c of centreRows) {
    const officer = officerFor(c);
    let on = recent; while (weekday(on) !== c.meetingDay) on = addDays(on, 1);
    for (; on <= addDays(t, 14); on = addDays(on, 7)) {
      const [x] = await db.insert(meetings).values({ centreId: c.id, heldOn: on, startTime: c.meetingTime!, code: `MT-D${c.id}-${on}` }).returning();
      if (on >= t) continue;
      const { sheet } = await meetingApi.one(officer, x.id);
      const collections = sheet!.loans.filter((l) => l.due > 0 && made.find((m) => m.id === l.id)?.behaviour === 'good' && rnd() < 0.97).map((l) => ({ loanId: l.id, amount: l.due, method: 'cash' as const }));
      await meetingApi.complete(officer, x.id, { attendance: sheet!.members.map((p, i) => { const status = i === 7 && rnd() < 0.7 ? 'absent' as const : rnd() < 0.86 ? 'present' as const : rnd() < 0.5 ? 'late' as const : 'absent' as const; return { clientId: p.id, status, arrivedAt: status === 'late' ? `${c.meetingTime!.slice(0, 2)}:${40 + p.id % 19}` : null, note: null }; }), collections, notes: null, issues: c.id === centreRows[1].id && on < addDays(t, -20) ? 'Two members asked to move the meeting to the afternoon' : null, endTime: null, gps: c.latitude ? { latitude: c.latitude + (rnd() - 0.5) * 0.002, longitude: c.longitude! + (rnd() - 0.5) * 0.002, accuracy: 12 } : null });
    }
  }
  // Work waiting for a decision.
  const planned = addDays(t, 3);
  const apply = (c: (typeof centreRows)[number], p: (typeof prods)[number], clientId: number, amount: number, purpose: string, rateBps?: number) => svc.create(officerFor(c), { type: 'individual', clientId, productId: p.id, principal: amount * R, rateBps, plannedDisbursementOn: planned, firstRepaymentOn: addMonths(planned, 1), purpose, collateral: null, allocations: [], income: 70_000 * R, expenses: (purpose === 'Sewing machine' ? 66_000 : 38_000) * R, otherPayments: 2500 * R });
  await apply(centreRows[0], agri, members.get(centreRows[0].id)![9], 60_000, 'Seeds and fertiliser');
  await apply(centreRows[1], emergency, members.get(centreRows[1].id)![8], 12_000, 'Roof repair');
  await apply(centreRows[3], women, members.get(centreRows[3].id)![9], 35_000, 'Sewing machine', 1200);
  const ready = await apply(centreRows[2], emergency, members.get(centreRows[2].id)![5], 10_000, 'School expenses');
  await svc.decide(managerFor(centreRows[2]), ready.id, true, null);
  const bad = made.find((m) => m.behaviour === 'stopped')!;
  await svc.requestWriteOff(officerFor(bad.centre), bad.id, 'Client moved away and cannot be found');
  const [{ total }] = await db.select({ total: count() }).from(loans), [{ people: p }] = await db.select({ people: count() }).from(clients);
  log(`Demo data ready: ${p} clients, ${total} loans. Sign in as admin@demo.lk with password ${DEMO_PASSWORD}`);
}
