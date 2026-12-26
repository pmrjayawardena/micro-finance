import { Body, Controller, Delete, Get, HttpCode, Inject, Injectable, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { and, asc, count, desc, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import { alias, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { audit } from '../common/audit';
import { assertBranch, branchScope, Can, CurrentUser, type Me } from '../common/auth';
import { IdPipe, like, pageShape, ReasonDto, zDate, zId, zMethod, zMoney, zMoneyPos, zOpt, zPhone, zRepaid, zText } from '../common/dto';
import { AppError, notFound } from '../common/errors';
import { can } from '../common/permissions';
import { DB, type Db, type Tx } from '../db/client';
import { branches, centres, clients, company, groupMembers, groups, guarantors, installments, loanAllocations, loanFees, loans, products, repaymentAllocations, repayments, reschedules, users, writeOffs } from '../db/schema';
import { addDays, addMonths, daysBetween, today } from '../domain/dates';
import { parseNic } from '../domain/nic';
import { type Frequency } from '../domain/schedule';
import { allocatePayment, buildSchedule, countOf, dueDates, effectiveRateBps, feeAmount, MAX_INSTALLMENTS, monthlyPayment, monthsOf, rateForAmount, splitEvenly, totalInterest } from '../domain/schedule';
import { moneyAccount, post } from './ledger';
import { queueMessage } from './messages';

// ---------------------------------------------------------------- products
const zBps = z.number().int().min(0).max(20_000);
const zCount = z.number().int().min(1).max(MAX_INSTALLMENTS), zBasis = z.enum(['year', 'month', 'loan']), zDays = z.number().int().min(5).max(7);
/** A length given as a number of installments also gets its nearest length in months. */
const sized = <T extends { termMonths: number; termCount?: number | null; frequency: Frequency; dailyDays?: number }>(t: T) => ({ ...t, termCount: t.termCount ?? null, termMonths: t.termCount ? monthsOf(t.termCount, t.frequency, t.dailyDays) : t.termMonths });
class ProductDto extends createZodDto(z.object({
  name: zText(120), description: zOpt(500), minAmount: zMoneyPos, maxAmount: zMoneyPos, rateBps: zBps,
  tiers: z.array(z.object({ minAmount: zMoneyPos, maxAmount: zMoneyPos, rateBps: zBps, description: z.string().trim().max(120).optional() })).max(10).default([]),
  interestType: z.enum(['flat', 'reducing_balance']), termMonths: z.number().int().min(1).max(120), frequency: zRepaid,
  termCount: zCount.nullish(), rateBasis: zBasis.default('year'), dailyDays: zDays.default(6),
  processingFeeBps: z.number().int().min(0).max(5000).default(0), insuranceFeeBps: z.number().int().min(0).max(5000).default(0),
  lateFeeFixed: zMoney.default(0), lateFeeBps: z.number().int().min(0).max(5000).default(0), graceDays: z.number().int().min(0).max(60).default(0), guarantorsRequired: z.number().int().min(0).max(5).default(0),
  requiresCollateral: z.boolean().default(false), allowsGroupLending: z.boolean().default(false), isActive: z.boolean().default(true),
}).superRefine((p, ctx) => {
  if (p.maxAmount < p.minAmount) ctx.addIssue({ code: 'custom', path: ['maxAmount'], message: 'MAX_BELOW_MIN' });
  if (p.rateBasis === 'loan' && p.interestType !== 'flat') ctx.addIssue({ code: 'custom', path: ['rateBasis'], message: 'RATE_NEEDS_FLAT' });
  if (countOf(p) > MAX_INSTALLMENTS) return ctx.addIssue({ code: 'custom', path: ['termMonths'], message: 'TOO_MANY_INSTALLMENTS' });
  if (p.processingFeeBps + p.insuranceFeeBps >= 10_000) ctx.addIssue({ code: 'custom', path: ['processingFeeBps'], message: 'INVALID' });
  // No loan on these terms may cost more in interest than the amount lent (Act No. 9 of 2026, s. 49).
  if ([p.rateBps, ...p.tiers.map((x) => x.rateBps)].some((rateBps) => p.maxAmount >= p.minAmount && totalInterest(buildSchedule({ principal: p.maxAmount, rateBps, termMonths: p.termMonths, termCount: p.termCount, rateBasis: p.rateBasis, dailyDays: p.dailyDays, frequency: p.frequency, interestType: p.interestType, firstRepaymentOn: '2026-01-01' })) > p.maxAmount)) ctx.addIssue({ code: 'custom', path: ['rateBps'], message: 'INTEREST_ABOVE_PRINCIPAL' });
  const t = [...p.tiers].sort((a, b) => a.minAmount - b.minAmount);
  if (t.some((x, i) => x.maxAmount < x.minAmount || (i > 0 && x.minAmount <= t[i - 1].maxAmount))) ctx.addIssue({ code: 'custom', path: ['tiers'], message: 'TIERS_OVERLAP' });
})) {}

@ApiTags('loan-products')
@Controller('loan-products')
export class ProductsController {
  constructor(@Inject(DB) private db: Db) {}
  @Get()
  list() {
    return this.db.select({ p: products, loans: sql<number>`(select count(*)::int from loans l where l.product_id = loan_products.id)` }).from(products).orderBy(desc(products.isActive), asc(products.name))
      .then((r) => r.map((x) => ({ ...x.p, loans: x.loans })));
  }
  @Post() @Can('products.write')
  create(@CurrentUser() me: Me, @Body() dto: ProductDto) {
    return this.db.transaction(async (tx) => {
      const [p] = await tx.insert(products).values(sized(dto)).returning();
      await audit(tx, me, 'create', 'product', p.id, dto);
      return p;
    });
  }
  /** Loans keep the terms they were created with, so editing a product never changes an existing loan. */
  @Put(':id') @Can('products.write')
  update(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() dto: ProductDto) {
    return this.db.transaction(async (tx) => {
      const [p] = await tx.update(products).set(sized(dto)).where(eq(products.id, id)).returning();
      if (!p) throw notFound();
      await audit(tx, me, 'update', 'product', id, dto);
      return p;
    });
  }
}

// ---------------------------------------------------------------- loans
const termsShape = { principal: zMoneyPos, rateBps: zBps, termMonths: z.number().int().min(1).max(120), termCount: zCount.nullish(), rateBasis: zBasis.default('year'), dailyDays: zDays.default(6), frequency: zRepaid, interestType: z.enum(['flat', 'reducing_balance']), firstRepaymentOn: zDate };
class PreviewDto extends createZodDto(z.object({ ...termsShape, disbursedOn: zDate.optional(), processingFeeBps: zBps.default(0), insuranceFeeBps: zBps.default(0) }).refine((t) => countOf(t) <= MAX_INSTALLMENTS, { path: ['termMonths'], message: 'TOO_MANY_INSTALLMENTS' }).refine((t) => t.rateBasis !== 'loan' || t.interestType === 'flat', { path: ['rateBasis'], message: 'RATE_NEEDS_FLAT' })) {}
export class CreateLoanDto extends createZodDto(z.object({
  type: z.enum(['individual', 'group']), clientId: zId.nullish(), groupId: zId.nullish(), productId: zId, principal: zMoneyPos,
  /** Length in months, or as an exact number of installments. */
  termMonths: z.number().int().min(1).max(120).optional(), termCount: zCount.optional(), frequency: zRepaid.optional(), dailyDays: zDays.optional(),
  /** A rate agreed for this loan alone. Left out, the product's rate for the amount is used. */
  rateBps: zBps.optional(),
  plannedDisbursementOn: zDate, firstRepaymentOn: zDate, purpose: zOpt(300), collateral: zOpt(300),
  /** The borrower's month, or the whole group's: what comes in, what the household spends, and other loan payments. */
  income: zMoney, expenses: zMoney, otherPayments: zMoney,
  allocations: z.array(z.object({ clientId: zId, amount: zMoneyPos, purpose: zOpt(200) })).max(20).default([]),
})) {}
export class DisburseDto extends createZodDto(z.object({ disbursedOn: zDate, firstRepaymentOn: zDate, method: zMethod, agreementSigned: z.boolean().default(false) })) {}
class GuarantorDto extends createZodDto(z.object({ name: zText(120), nic: z.string().trim().toUpperCase().refine((v) => parseNic(v) !== null, 'INVALID_NIC'), phone: zPhone, address: zOpt(300), relationship: zOpt(80) })) {}
export class RescheduleDto extends createZodDto(z.object({ installments: z.number().int().min(1).max(MAX_INSTALLMENTS), firstDueOn: zDate, reason: zText(500), agreed: z.boolean() })) {}
class DatesDto extends createZodDto(z.object({ plannedDisbursementOn: zDate, firstRepaymentOn: zDate })) {}
class WaiveDto extends createZodDto(z.object({ amount: zMoneyPos, reason: zText(500) })) {}
export class RepaymentDto extends createZodDto(z.object({ loanId: zId, amount: zMoneyPos, paidOn: zDate, method: zMethod, reference: zOpt(100), notes: zOpt(300), idempotencyKey: z.string().min(8).max(80) })) {}
const LOAN_STATUS = ['pending', 'approved', 'rejected', 'cancelled', 'active', 'closed', 'written_off'] as const;
class LoanQuery extends createZodDto(z.object({ ...pageShape, status: z.enum(LOAN_STATUS).optional(), centreId: zId.optional() })) {}
class RepaymentQuery extends createZodDto(z.object({ ...pageShape, from: zDate.optional(), to: zDate.optional(), centreId: zId.optional() })) {}
class DecisionDto extends createZodDto(z.object({ note: zOpt(500) })) {}

const creator = alias(users, 'creator'), approver = alias(users, 'approver'), disburser = alias(users, 'disburser');
const person = (t: { firstName: AnyPgColumn; lastName: AnyPgColumn }) => sql<string | null>`${t.firstName} || ' ' || ${t.lastName}`;
export const borrower = sql<string>`coalesce(${clients.firstName} || ' ' || ${clients.lastName}, ${groups.name})`;

const ADULT_AGE = 18;
/** Officers may record a payment this many days late; older dates need a manager, accountant or administrator. */
export const BACKDATE_DAYS = 7;
const isAdult = (birthDate: string | null, on: string) => birthDate !== null && addMonths(birthDate, ADULT_AGE * 12) <= on;
/** What is left of the borrower's month once living costs and every loan payment are met. */
export const monthLeft = (l: { income: number | null; expenses: number | null; otherPayments: number | null }, payment: number) => (l.income === null ? null : l.income - (l.expenses ?? 0) - (l.otherPayments ?? 0) - payment);
const feesDue = (l: { feesCharged: number; feesPaid: number }) => l.feesCharged - l.feesPaid;
const balanceOf = (l: { principal: number; totalInterest: number; principalPaid: number; interestPaid: number }) => l.principal + l.totalInterest - l.principalPaid - l.interestPaid;
function checkFirstDate(paidOut: string, first: string) {
  if (first <= paidOut) throw new AppError('FIRST_PAYMENT_TOO_EARLY');
  if (first > addMonths(paidOut, 12)) throw new AppError('FIRST_PAYMENT_TOO_LATE');
}

@Injectable()
export class LoansService {
  /** Turned off only while demo history is being created. */
  limitBackdating = true;
  constructor(@Inject(DB) private db: Db) {}

  /** Everyone answering for the loan must still be active, not only on the day they applied. */
  private async checkBorrower(tx: Tx, l: typeof loans.$inferSelect) {
    if (l.clientId) {
      const [c] = await tx.select({ status: clients.status }).from(clients).where(eq(clients.id, l.clientId));
      if (c.status !== 'active') throw new AppError('CLIENT_NOT_ACTIVE');
      return;
    }
    const [g] = await tx.select({ status: groups.status }).from(groups).where(eq(groups.id, l.groupId!));
    if (g.status !== 'active') throw new AppError('GROUP_NOT_ACTIVE');
    const people = await tx.select({ status: clients.status }).from(loanAllocations).innerJoin(clients, eq(clients.id, loanAllocations.clientId)).where(eq(loanAllocations.loanId, l.id));
    if (people.some((p) => p.status !== 'active')) throw new AppError('CLIENT_NOT_ACTIVE');
  }

  /** The officer in charge of the centre, provided it may lend at the moment. */
  private async openCentre(tx: Tx, id: number) {
    const [c] = await tx.select({ officerId: centres.officerId, suspended: centres.suspended }).from(centres).where(eq(centres.id, id));
    if (c.suspended) throw new AppError('CENTRE_SUSPENDED');
    return c.officerId;
  }

  async lock(tx: Tx, me: Me, id: number) {
    const [l] = await tx.select().from(loans).where(eq(loans.id, id)).for('update');
    if (!l) throw notFound();
    assertBranch(me, l.branchId);
    return l;
  }

  async create(me: Me, dto: CreateLoanDto, appliedOn = today()) {
    checkFirstDate(dto.plannedDisbursementOn, dto.firstRepaymentOn);
    return this.db.transaction(async (tx) => {
      const [p] = await tx.select().from(products).where(eq(products.id, dto.productId));
      if (!p || !p.isActive) throw new AppError('PRODUCT_INACTIVE');
      if (dto.principal < p.minAmount || dto.principal > p.maxAmount) throw new AppError('AMOUNT_OUT_OF_RANGE', 400, { min: p.minAmount, max: p.maxAmount });
      if (p.requiresCollateral && !dto.collateral) throw new AppError('COLLATERAL_REQUIRED');
      let branchId: number, centreId: number | null, officerId: number | null = null;

      if (dto.type === 'individual') {
        if (!dto.clientId) throw new AppError('BORROWER_REQUIRED');
        const [c] = await tx.select().from(clients).where(eq(clients.id, dto.clientId)).for('update');
        if (!c) throw notFound();
        assertBranch(me, c.branchId);
        if (c.status !== 'active') throw new AppError('CLIENT_NOT_ACTIVE');
        if (!isAdult(c.birthDate, appliedOn)) throw new AppError('UNDER_AGE');
        const [open] = await tx.select({ number: loans.number }).from(loans).where(and(eq(loans.clientId, c.id), inArray(loans.status, ['pending', 'approved', 'active']), eq(loans.productId, p.id))).limit(1);
        if (open) throw new AppError('ALREADY_HAS_LOAN', 409, { number: open.number });
        ({ branchId, centreId } = c);
      } else {
        if (!p.allowsGroupLending) throw new AppError('PRODUCT_NOT_FOR_GROUPS');
        if (!dto.groupId) throw new AppError('BORROWER_REQUIRED');
        const [g] = await tx.select({ g: groups, branchId: centres.branchId }).from(groups).innerJoin(centres, eq(centres.id, groups.centreId)).where(eq(groups.id, dto.groupId)).for('update', { of: groups });
        if (!g) throw notFound();
        assertBranch(me, g.branchId);
        if (g.g.status !== 'active') throw new AppError('GROUP_NOT_ACTIVE');
        const [open] = await tx.select({ number: loans.number }).from(loans).where(and(eq(loans.groupId, g.g.id), inArray(loans.status, ['pending', 'approved', 'active']))).limit(1);
        if (open) throw new AppError('ALREADY_HAS_LOAN', 409, { number: open.number });
        const members = await tx.select({ id: groupMembers.clientId, status: clients.status, birthDate: clients.birthDate }).from(groupMembers).innerJoin(clients, eq(clients.id, groupMembers.clientId)).where(eq(groupMembers.groupId, g.g.id));
        const active = new Set(members.filter((m) => m.status === 'active').map((m) => m.id));
        const ids = dto.allocations.map((a) => a.clientId);
        if (!ids.length || new Set(ids).size !== ids.length || ids.some((i) => !active.has(i))) throw new AppError('ALLOCATION_NOT_MEMBER');
        if (members.some((m) => ids.includes(m.id) && !isAdult(m.birthDate, appliedOn))) throw new AppError('UNDER_AGE');
        if (dto.allocations.reduce((s, a) => s + a.amount, 0) !== dto.principal) throw new AppError('ALLOCATION_MISMATCH');
        branchId = g.branchId; centreId = g.g.centreId;
      }
      if (centreId) officerId = (await this.openCentre(tx, centreId)) ?? null;

      const standardRateBps = rateForAmount(p, dto.principal);
      const terms = { principal: dto.principal, rateBps: dto.rateBps ?? standardRateBps, rateBasis: p.rateBasis, interestType: p.interestType, firstRepaymentOn: dto.firstRepaymentOn,
        ...sized({ frequency: dto.frequency ?? p.frequency, dailyDays: dto.dailyDays ?? p.dailyDays, termMonths: dto.termMonths ?? p.termMonths, termCount: dto.termCount ?? (dto.termMonths ? null : p.termCount) }) };
      if (countOf(terms) > MAX_INSTALLMENTS) throw new AppError('TOO_MANY_INSTALLMENTS');
      // A daily loan never starts on a day nobody collects.
      terms.firstRepaymentOn = dueDates(terms.firstRepaymentOn, 1, terms.frequency, terms.dailyDays)[0];
      const plan = buildSchedule(terms), interestTotal = totalInterest(plan), processingFee = feeAmount(dto.principal, p.processingFeeBps), insuranceFee = feeAmount(dto.principal, p.insuranceFeeBps);
      if (interestTotal > dto.principal) throw new AppError('INTEREST_ABOVE_PRINCIPAL');
      const [l] = await tx.insert(loans).values({
        ...terms, standardRateBps, income: dto.income, expenses: dto.expenses, otherPayments: dto.otherPayments, lateFeeFixed: p.lateFeeFixed, lateFeeBps: p.lateFeeBps, graceDays: p.graceDays, guarantorsRequired: p.guarantorsRequired,
        effectiveRateBps: effectiveRateBps(dto.principal - processingFee - insuranceFee, dto.plannedDisbursementOn, plan), type: dto.type, clientId: dto.type === 'individual' ? dto.clientId : null, groupId: dto.type === 'group' ? dto.groupId : null,
        centreId, branchId, officerId: officerId ?? me.id, productId: p.id, purpose: dto.purpose, collateral: dto.collateral,
        totalInterest: interestTotal, processingFee, insuranceFee,
        plannedDisbursementOn: dto.plannedDisbursementOn, appliedOn, createdBy: me.id,
        number: sql`${dto.type === 'group' ? 'GL-' : 'LN-'}::text || lpad(nextval('loan_number_seq')::text, 6, '0')`,
      }).returning({ id: loans.id, number: loans.number });
      if (dto.type === 'group') await tx.insert(loanAllocations).values(dto.allocations.map((a) => ({ ...a, loanId: l.id })));
      await audit(tx, me, 'apply', 'loan', l.id, { number: l.number, principal: dto.principal, ...(terms.rateBps !== standardRateBps ? { rateBps: terms.rateBps, standardRateBps } : {}) });
      return l;
    });
  }

  async decide(me: Me, id: number, approve: boolean, note: string | null, on = today()) {
    return this.db.transaction(async (tx) => {
      const l = await this.lock(tx, me, id);
      if (l.status !== 'pending') throw new AppError('WRONG_LOAN_STATUS');
      if (l.createdBy === me.id) throw new AppError('SELF_APPROVAL', 403);
      if (approve) {
        await this.checkBorrower(tx, l);
        if (l.totalInterest > l.principal) throw new AppError('INTEREST_ABOVE_PRINCIPAL');
        const [{ n }] = await tx.select({ n: count() }).from(guarantors).where(eq(guarantors.loanId, id));
        if (n < l.guarantorsRequired) throw new AppError('GUARANTORS_MISSING', 400, { n: l.guarantorsRequired });
        // Lending someone more than their month can carry has to be explained by the person who approves it.
        const left = monthLeft(l, monthlyPayment(buildSchedule(l), l.frequency, l.dailyDays));
        if (left !== null && left < 0 && !note) throw new AppError('EXPLAIN_AFFORDABILITY');
      }
      await tx.update(loans).set({ status: approve ? 'approved' : 'rejected', approvedBy: me.id, approvedOn: on, decisionNote: note }).where(eq(loans.id, id));
      await audit(tx, me, approve ? 'approve' : 'reject', 'loan', id, { number: l.number, note });
      return { id };
    });
  }

  async cancel(me: Me, id: number, reason: string) {
    return this.db.transaction(async (tx) => {
      const l = await this.lock(tx, me, id);
      if (l.status !== 'pending' && l.status !== 'approved') throw new AppError('WRONG_LOAN_STATUS');
      await tx.update(loans).set({ status: 'cancelled', decisionNote: reason, closedOn: today() }).where(eq(loans.id, id));
      await audit(tx, me, 'cancel', 'loan', id, { number: l.number, reason });
      return { id };
    });
  }

  /** New dates before pay-out. The agreement has to be printed and signed again. */
  async changeDates(me: Me, id: number, dto: DatesDto) {
    checkFirstDate(dto.plannedDisbursementOn, dto.firstRepaymentOn);
    return this.db.transaction(async (tx) => {
      const l = await this.lock(tx, me, id);
      if (l.status !== 'pending' && l.status !== 'approved') throw new AppError('WRONG_LOAN_STATUS');
      dto = { ...dto, firstRepaymentOn: dueDates(dto.firstRepaymentOn, 1, l.frequency, l.dailyDays)[0] };
      await tx.update(loans).set({ ...dto, effectiveRateBps: effectiveRateBps(l.principal - l.processingFee - l.insuranceFee, dto.plannedDisbursementOn, buildSchedule({ ...l, ...dto })) }).where(eq(loans.id, id));
      await audit(tx, me, 'change_dates', 'loan', id, { number: l.number, ...dto });
      return { id };
    });
  }

  /** Pays the loan out: writes the schedule, deducts fees up front and posts to the ledger, all or nothing. */
  async disburse(me: Me, id: number, dto: DisburseDto) {
    if (dto.disbursedOn > today()) throw new AppError('DATE_IN_FUTURE');
    checkFirstDate(dto.disbursedOn, dto.firstRepaymentOn);
    return this.db.transaction(async (tx) => {
      const l = await this.lock(tx, me, id);
      if (l.status !== 'approved') throw new AppError('WRONG_LOAN_STATUS');
      if (dto.disbursedOn < l.approvedOn!) throw new AppError('DISBURSED_BEFORE_APPROVAL');
      if (!dto.agreementSigned) throw new AppError('AGREEMENT_NOT_SIGNED');
      // The borrower signed these installment dates. New dates need a new agreement.
      if (dto.firstRepaymentOn !== l.firstRepaymentOn) throw new AppError('DATES_NOT_AS_SIGNED');
      if (l.totalInterest > l.principal) throw new AppError('INTEREST_ABOVE_PRINCIPAL');
      await this.checkBorrower(tx, l);
      if (l.centreId) await this.openCentre(tx, l.centreId);
      const schedule = buildSchedule({ ...l, firstRepaymentOn: dto.firstRepaymentOn });
      await tx.insert(installments).values(schedule.map((s) => ({ loanId: id, number: s.number, dueOn: s.dueOn, principal: s.principal, interest: s.interest })));
      await tx.update(loans).set({ status: 'active', disbursedOn: dto.disbursedOn, firstRepaymentOn: dto.firstRepaymentOn, disbursementMethod: dto.method, disbursedBy: me.id, agreementSignedOn: dto.disbursedOn }).where(eq(loans.id, id));
      await post(tx, me, { postedOn: dto.disbursedOn, description: `Loan ${l.number} disbursed`, kind: 'disbursement', reference: l.number, branchId: l.branchId }, [
        { account: 'loans_receivable', debit: l.principal },
        { account: moneyAccount(dto.method), credit: l.principal - l.processingFee - l.insuranceFee },
        { account: 'fee_income', credit: l.processingFee }, { account: 'insurance_payable', credit: l.insuranceFee },
      ]);
      await queueMessage(tx, 'paid_out', l.id, `paid-out-${l.id}`, { amount: l.principal - l.processingFee - l.insuranceFee, date: schedule[0].dueOn, due: schedule[0].total });
      await audit(tx, me, 'disburse', 'loan', id, { number: l.number, method: dto.method, on: dto.disbursedOn });
      return { id };
    });
  }

  async repay(me: Me, dto: RepaymentDto) { return this.db.transaction((tx) => this.repayIn(tx, me, dto)); }

  async repayIn(tx: Tx, me: Me, dto: RepaymentDto & { meetingId?: number }) {
    if (dto.paidOn > today()) throw new AppError('DATE_IN_FUTURE');
    const l = await this.lock(tx, me, dto.loanId);
    // Checked after the lock: a double click or a retried request returns the first receipt instead of charging twice.
    const [same] = await tx.select().from(repayments).where(eq(repayments.idempotencyKey, dto.idempotencyKey));
    if (same) {
      if (same.loanId !== dto.loanId || same.amount !== dto.amount) throw new AppError('BAD_REQUEST', 409);
      return { id: same.id, receiptNo: same.receiptNo, closed: l.status === 'closed' };
    }
    const recovery = l.status === 'written_off';
    if (l.status !== 'active' && !recovery) throw new AppError('LOAN_NOT_ACTIVE', 400, { number: l.number });
    if (recovery && dto.paidOn < l.closedOn!) throw new AppError('PAID_BEFORE_WRITE_OFF');
    if (this.limitBackdating && !can(me.role, 'repayments.reverse') && daysBetween(dto.paidOn, today()) > BACKDATE_DAYS) throw new AppError('BACKDATE_LIMIT', 403, { days: BACKDATE_DAYS });
    if (dto.paidOn < l.disbursedOn!) throw new AppError('PAID_BEFORE_DISBURSED');
    // Installments are paid before late fees. Fees are not chased once a loan has been written off.
    const onLoan = balanceOf(l), owed = onLoan + (recovery ? 0 : feesDue(l));
    if (dto.amount > owed) throw new AppError('OVERPAYMENT', 400, { max: owed, number: l.number });

    const open = await tx.select().from(installments).where(and(eq(installments.loanId, l.id), sql`${installments.principalPaid} + ${installments.interestPaid} < ${installments.principal} + ${installments.interest}`)).orderBy(asc(installments.number));
    const { allocations } = allocatePayment(open, Math.min(dto.amount, onLoan));
    const principal = allocations.reduce((s, a) => s + a.principal, 0), interest = allocations.reduce((s, a) => s + a.interest, 0);
    const fees = dto.amount - principal - interest, closed = !recovery && dto.amount === owed;
    const [r] = await tx.insert(repayments).values({
      idempotencyKey: dto.idempotencyKey, loanId: l.id, branchId: l.branchId, centreId: l.centreId, meetingId: dto.meetingId ?? null, amount: dto.amount, principal, interest, fees, isRecovery: recovery,
      paidOn: dto.paidOn, daysLate: open.length ? Math.max(0, daysBetween(open[0].dueOn, dto.paidOn)) : 0, method: dto.method, reference: dto.reference, notes: dto.notes, receivedBy: me.id,
      receiptNo: sql`'RC-' || lpad(nextval('receipt_no_seq')::text, 7, '0')`,
    }).returning({ id: repayments.id, receiptNo: repayments.receiptNo });
    if (allocations.length) await tx.insert(repaymentAllocations).values(allocations.map((a) => ({ ...a, repaymentId: r.id })));
    for (const a of allocations) {
      await tx.update(installments).set({ principalPaid: sql`${installments.principalPaid} + ${a.principal}`, interestPaid: sql`${installments.interestPaid} + ${a.interest}` }).where(eq(installments.id, a.installmentId));
    }
    await tx.update(loans).set({ principalPaid: l.principalPaid + principal, interestPaid: l.interestPaid + interest, feesPaid: l.feesPaid + fees, ...(closed ? { status: 'closed' as const, closedOn: dto.paidOn } : {}) }).where(eq(loans.id, l.id));
    // A loan paid in full no longer needs a write-off decision.
    if (closed) await tx.update(writeOffs).set({ status: 'rejected', decidedBy: me.id, decidedOn: dto.paidOn, decisionNote: 'Loan paid in full' }).where(and(eq(writeOffs.loanId, l.id), eq(writeOffs.status, 'pending')));
    await post(tx, me, { postedOn: dto.paidOn, description: `${recovery ? 'Recovery on written-off' : 'Repayment for'} loan ${l.number}`, kind: recovery ? 'recovery' : 'repayment', reference: r.receiptNo, branchId: l.branchId }, [
      { account: moneyAccount(dto.method), debit: dto.amount }, ...(recovery ? [{ account: 'recoveries' as const, credit: dto.amount }] : [{ account: 'loans_receivable' as const, credit: principal }, { account: 'interest_income' as const, credit: interest }, { account: 'late_fee_income' as const, credit: fees }]),
    ]);
    await queueMessage(tx, 'receipt', l.id, `receipt-${r.id}`, { amount: dto.amount, receipt: r.receiptNo, balance: owed - dto.amount });
    await audit(tx, me, 'repay', 'loan', l.id, { receipt: r.receiptNo, amount: dto.amount });
    return { ...r, closed };
  }

  /** Reversing keeps the original receipt, marks it reversed and posts the opposite entry. Nothing is deleted. */
  async reverse(me: Me, id: number, reason: string) {
    return this.db.transaction(async (tx) => {
      const [peek] = await tx.select({ loanId: repayments.loanId }).from(repayments).where(eq(repayments.id, id));
      if (!peek) throw notFound();
      const l = await this.lock(tx, me, peek.loanId);
      const [r] = await tx.select().from(repayments).where(eq(repayments.id, id));
      if (r.reversedAt) throw new AppError('ALREADY_REVERSED');
      if (r.isRecovery ? l.status !== 'written_off' : l.status !== 'active' && l.status !== 'closed') throw new AppError('WRONG_LOAN_STATUS');
      for (const a of await tx.select().from(repaymentAllocations).where(eq(repaymentAllocations.repaymentId, id))) {
        await tx.update(installments).set({ principalPaid: sql`${installments.principalPaid} - ${a.principal}`, interestPaid: sql`${installments.interestPaid} - ${a.interest}` }).where(eq(installments.id, a.installmentId));
      }
      await tx.update(repayments).set({ reversedAt: new Date(), reversedOn: today(), reversedBy: me.id, reversalReason: reason }).where(eq(repayments.id, id));
      await tx.update(loans).set({ principalPaid: l.principalPaid - r.principal, interestPaid: l.interestPaid - r.interest, feesPaid: l.feesPaid - r.fees, ...(r.isRecovery ? {} : { status: 'active' as const, closedOn: null }) }).where(eq(loans.id, l.id));
      await post(tx, me, { postedOn: today(), description: `Reversal of receipt ${r.receiptNo}`, kind: 'reversal', reference: r.receiptNo, branchId: l.branchId }, [
        ...(r.isRecovery ? [{ account: 'recoveries' as const, debit: r.amount }] : [{ account: 'loans_receivable' as const, debit: r.principal }, { account: 'interest_income' as const, debit: r.interest }, { account: 'late_fee_income' as const, debit: r.fees }]), { account: moneyAccount(r.method), credit: r.amount },
      ]);
      await audit(tx, me, 'reverse', 'repayment', id, { receipt: r.receiptNo, amount: r.amount, reason });
      return { id };
    });
  }

  /** Charges the late fee once for each installment still unpaid after its days of grace. Interest and fees together never pass the amount lent. */
  async chargeLateFees(on = today()) {
    const waiting = await this.db.selectDistinct({ id: loans.id }).from(loans).innerJoin(installments, eq(installments.loanId, loans.id)).where(and(eq(loans.status, 'active'), sql`(${loans.lateFeeFixed} > 0 or ${loans.lateFeeBps} > 0)`, sql`${installments.dueOn} + ${loans.graceDays} < ${on}::date`,
      sql`${installments.principalPaid} + ${installments.interestPaid} < ${installments.principal} + ${installments.interest}`, sql`not exists (select 1 from loan_fees f where f.installment_id = ${installments.id})`));
    let charged = 0;
    for (const { id } of waiting) await this.db.transaction(async (tx) => {
      const [l] = await tx.select().from(loans).where(eq(loans.id, id)).for('update');
      if (l.status !== 'active') return;
      const late = await tx.select().from(installments).where(and(eq(installments.loanId, id), sql`${installments.dueOn} + ${l.graceDays}::int < ${on}::date`, sql`${installments.principalPaid} + ${installments.interestPaid} < ${installments.principal} + ${installments.interest}`, sql`not exists (select 1 from loan_fees f where f.installment_id = ${installments.id})`)).orderBy(asc(installments.number));
      let room = l.principal - l.totalInterest - l.feesCharged, sum = 0;
      for (const i of late) {
        const unpaid = i.principal + i.interest - i.principalPaid - i.interestPaid, fee = Math.max(0, Math.min(room, Math.floor((l.lateFeeFixed + feeAmount(unpaid, l.lateFeeBps)) / 100) * 100));
        const added = await tx.insert(loanFees).values({ loanId: id, installmentId: i.id, amount: fee, chargedOn: on }).onConflictDoNothing().returning({ id: loanFees.id });
        if (added.length) { room -= fee; sum += fee; charged++; }
      }
      if (sum) await tx.update(loans).set({ feesCharged: l.feesCharged + sum }).where(eq(loans.id, id));
    });
    return charged;
  }

  async waiveFees(me: Me, id: number, amount: number, reason: string) {
    return this.db.transaction(async (tx) => {
      const l = await this.lock(tx, me, id);
      if (l.status !== 'active') throw new AppError('LOAN_NOT_ACTIVE', 400, { number: l.number });
      if (amount > feesDue(l)) throw new AppError('WAIVE_TOO_MUCH', 400, { max: feesDue(l) });
      await tx.insert(loanFees).values({ loanId: id, amount: -amount, chargedOn: today(), reason, createdBy: me.id });
      const closed = balanceOf(l) === 0 && amount === feesDue(l);
      await tx.update(loans).set({ feesCharged: l.feesCharged - amount, ...(closed ? { status: 'closed' as const, closedOn: today() } : {}) }).where(eq(loans.id, id));
      await audit(tx, me, 'waive_fees', 'loan', id, { number: l.number, amount, reason });
      return { id };
    });
  }

  /** Spreads what is still owed over new dates. No interest is added, and the old schedule is kept on record. */
  async reschedule(me: Me, id: number, dto: RescheduleDto) {
    const t = today();
    if (!dto.agreed) throw new AppError('CHANGE_NOT_AGREED');
    if (dto.firstDueOn <= t) throw new AppError('FIRST_PAYMENT_TOO_EARLY');
    if (dto.firstDueOn > addMonths(t, 12)) throw new AppError('FIRST_PAYMENT_TOO_LATE');
    return this.db.transaction(async (tx) => {
      const l = await this.lock(tx, me, id);
      if (l.status !== 'active') throw new AppError('LOAN_NOT_ACTIVE', 400, { number: l.number });
      if (l.createdBy === me.id) throw new AppError('SELF_APPROVAL', 403);
      const all = await tx.select().from(installments).where(eq(installments.loanId, id)).orderBy(asc(installments.number));
      const open = all.filter((i) => i.principalPaid + i.interestPaid < i.principal + i.interest);
      if (!open.length) throw new AppError('NOTHING_TO_RESCHEDULE');
      const principal = l.principal - l.principalPaid, interest = l.totalInterest - l.interestPaid;
      if (principal + interest < dto.installments * 100) throw new AppError('TOO_MANY_INSTALLMENTS');
      // What was already paid stays where it is; only the unpaid part moves. Rows that receipts point to are kept.
      for (const i of open) await tx.update(installments).set({ principal: i.principalPaid, interest: i.interestPaid }).where(eq(installments.id, i.id));
      await tx.execute(sql`delete from installments i where i.loan_id = ${id} and i.principal = 0 and i.interest = 0 and not exists (select 1 from repayment_allocations a where a.installment_id = i.id)`);
      const kept = await tx.select({ n: installments.number }).from(installments).where(eq(installments.loanId, id)), from = Math.max(0, ...kept.map((k) => k.n));
      const plan = splitEvenly(principal, interest, dto.installments, dto.firstDueOn, l.frequency, l.dailyDays);
      await tx.insert(installments).values(plan.map((s) => ({ loanId: id, number: from + s.number, dueOn: s.dueOn, principal: s.principal, interest: s.interest })));
      await tx.insert(reschedules).values({ loanId: id, onDay: t, reason: dto.reason, installments: dto.installments, firstDueOn: dto.firstDueOn, createdBy: me.id, before: all.map(({ number, dueOn, principal, interest, principalPaid, interestPaid }) => ({ number, dueOn, principal, interest, principalPaid, interestPaid })) });
      await tx.update(loans).set({ rescheduledOn: t }).where(eq(loans.id, id));
      await audit(tx, me, 'reschedule', 'loan', id, { number: l.number, installments: dto.installments, firstDueOn: dto.firstDueOn, reason: dto.reason });
      return { id };
    });
  }

  async addGuarantor(me: Me, id: number, dto: GuarantorDto) {
    const nicKey = parseNic(dto.nic)!.key;
    return this.db.transaction(async (tx) => {
      const l = await this.lock(tx, me, id);
      if (l.status !== 'pending' && l.status !== 'approved') throw new AppError('WRONG_LOAN_STATUS');
      const borrowers = await tx.select({ key: clients.nicKey }).from(clients).where(or(l.clientId ? eq(clients.id, l.clientId) : undefined, sql`${clients.id} in (select client_id from loan_allocations where loan_id = ${id})`));
      if (borrowers.some((b) => b.key === nicKey)) throw new AppError('GUARANTOR_IS_BORROWER');
      const [g] = await tx.insert(guarantors).values({ ...dto, nicKey, loanId: id }).onConflictDoNothing().returning({ id: guarantors.id });
      if (!g) throw new AppError('GUARANTOR_EXISTS', 409);
      await audit(tx, me, 'add_guarantor', 'loan', id, { number: l.number, name: dto.name });
      return g;
    });
  }
  async removeGuarantor(me: Me, id: number, guarantorId: number) {
    return this.db.transaction(async (tx) => {
      const l = await this.lock(tx, me, id);
      if (l.status !== 'pending') throw new AppError('WRONG_LOAN_STATUS');
      const [g] = await tx.delete(guarantors).where(and(eq(guarantors.id, guarantorId), eq(guarantors.loanId, id))).returning({ name: guarantors.name });
      if (!g) throw notFound();
      await audit(tx, me, 'remove_guarantor', 'loan', id, { number: l.number, name: g.name });
      return { id };
    });
  }

  async requestWriteOff(me: Me, id: number, reason: string, on = today()) {
    return this.db.transaction(async (tx) => {
      const l = await this.lock(tx, me, id);
      if (l.status !== 'active') throw new AppError('LOAN_NOT_ACTIVE', 400, { number: l.number });
      const [open] = await tx.select({ id: writeOffs.id }).from(writeOffs).where(and(eq(writeOffs.loanId, id), eq(writeOffs.status, 'pending')));
      if (open) throw new AppError('WRITE_OFF_PENDING');
      const [w] = await tx.insert(writeOffs).values({ loanId: id, amount: l.principal - l.principalPaid, reason, requestedBy: me.id, requestedOn: on }).returning({ id: writeOffs.id });
      await audit(tx, me, 'request_write_off', 'loan', id, { number: l.number, reason });
      return w;
    });
  }

  async decideWriteOff(me: Me, id: number, approve: boolean, note: string | null, on = today()) {
    return this.db.transaction(async (tx) => {
      const [peek] = await tx.select({ loanId: writeOffs.loanId }).from(writeOffs).where(eq(writeOffs.id, id));
      if (!peek) throw notFound();
      const l = await this.lock(tx, me, peek.loanId);
      const [w] = await tx.select().from(writeOffs).where(eq(writeOffs.id, id));
      if (w.status !== 'pending') throw new AppError('ALREADY_DECIDED');
      if (w.requestedBy === me.id) throw new AppError('SELF_APPROVAL', 403);
      if (approve && l.status !== 'active') throw new AppError('LOAN_NOT_ACTIVE', 400, { number: l.number });
      // Money may have come in since the request, so the amount is taken again at approval.
      const amount = approve ? l.principal - l.principalPaid : w.amount;
      await tx.update(writeOffs).set({ status: approve ? 'approved' : 'rejected', amount, decidedBy: me.id, decidedOn: on, decisionNote: note }).where(eq(writeOffs.id, id));
      if (approve) {
        await tx.update(loans).set({ status: 'written_off', closedOn: on }).where(eq(loans.id, l.id));
        await post(tx, me, { postedOn: on, description: `Loan ${l.number} written off`, kind: 'write_off', reference: l.number, branchId: l.branchId }, [{ account: 'loan_losses', debit: amount }, { account: 'loans_receivable', credit: amount }]);
      }
      await audit(tx, me, approve ? 'approve_write_off' : 'reject_write_off', 'loan', l.id, { number: l.number, amount, note });
      return { id };
    });
  }
}

@ApiTags('loans')
@Controller('loans')
export class LoansController {
  constructor(@Inject(DB) private db: Db, private svc: LoansService) {}

  @Get()
  async list(@CurrentUser() me: Me, @Query() q: LoanQuery) {
    const scope = branchScope(me, q.branchId), t = today();
    const where = and(scope ? eq(loans.branchId, scope) : undefined, q.status ? eq(loans.status, q.status) : undefined, q.centreId ? eq(loans.centreId, q.centreId) : undefined,
      q.q ? or(ilike(loans.number, like(q.q)), sql`${borrower} ilike ${like(q.q)}`, ilike(clients.nic, like(q.q))) : undefined);
    const from = <T extends { leftJoin: any }>(x: T) => x.leftJoin(clients, eq(clients.id, loans.clientId)).leftJoin(groups, eq(groups.id, loans.groupId));
    const overdueSince = sql<string | null>`(select min(${installments.dueOn}) from ${installments} where ${installments.loanId} = ${loans.id} and ${installments.dueOn} < ${t} and ${installments.principalPaid} + ${installments.interestPaid} < ${installments.principal} + ${installments.interest})`;
    const items: any[] = await from(this.db.select({
      id: loans.id, number: loans.number, type: loans.type, status: loans.status, borrower, productName: products.name, centreName: centres.name, principal: loans.principal, frequency: loans.frequency, appliedOn: loans.appliedOn, disbursedOn: loans.disbursedOn,
      outstanding: sql<number>`(case when ${loans.status} = 'active' then ${loans.principal} + ${loans.totalInterest} - ${loans.principalPaid} - ${loans.interestPaid} else 0 end)::float8`,
      nextDueOn: sql<string | null>`case when ${loans.status} = 'active' then (select min(i.due_on)::text from installments i where i.loan_id = ${loans.id} and i.due_on >= ${t} and i.principal_paid + i.interest_paid < i.principal + i.interest) end`,
      overdueSince: sql<string | null>`case when ${loans.status} = 'active' then ${overdueSince}::text end`,
    }).from(loans)).innerJoin(products, eq(products.id, loans.productId)).leftJoin(centres, eq(centres.id, loans.centreId)).where(where).orderBy(desc(loans.id)).limit(q.pageSize).offset((q.page - 1) * q.pageSize);
    const active = sql`${loans.status} = 'active'`;
    const [{ total, ...summary }]: any = await from(this.db.select({ total: count(), active: sql`count(*) filter (where ${active})::int`, principal: sql`coalesce(sum(${loans.principal}) filter (where ${active}),0)::float8`, outstanding: sql`coalesce(sum(${loans.principal} + ${loans.totalInterest} - ${loans.principalPaid} - ${loans.interestPaid}) filter (where ${active}),0)::float8`, late: sql`count(*) filter (where ${active} and ${overdueSince} is not null)::int` }).from(loans)).where(where);
    return { summary, items: items.map(({ overdueSince: s, ...i }) => ({ ...i, daysOverdue: s ? daysBetween(s, t) : 0 })), total, page: q.page, pageSize: q.pageSize };
  }

  @Post('preview') @HttpCode(200)
  preview(@Body() dto: PreviewDto) {
    const schedule = buildSchedule(dto);
    const interest = totalInterest(schedule), processingFee = feeAmount(dto.principal, dto.processingFeeBps), insuranceFee = feeAmount(dto.principal, dto.insuranceFeeBps);
    const paidOut = dto.disbursedOn && dto.disbursedOn < dto.firstRepaymentOn ? dto.disbursedOn : dto.frequency === 'monthly' ? addMonths(dto.firstRepaymentOn, -1) : addDays(dto.firstRepaymentOn, { daily: -1, weekly: -7, biweekly: -14 }[dto.frequency]);
    return { effectiveRateBps: effectiveRateBps(dto.principal - processingFee - insuranceFee, paidOut, schedule), aboveCap: interest > dto.principal, monthly: monthlyPayment(schedule, dto.frequency, dto.dailyDays), schedule, totalInterest: interest, totalPayable: dto.principal + interest, installment: schedule[0].total, processingFee, insuranceFee, netDisbursed: dto.principal - processingFee - insuranceFee };
  }

  @Get(':id')
  async one(@CurrentUser() me: Me, @Param('id', IdPipe) id: number) {
    const [row] = await this.db.select({
      l: loans, borrower, productName: products.name, centreName: centres.name, branchName: branches.name, clientPhone: clients.phone, clientNic: clients.nic, clientAddress: clients.address, clientLanguage: clients.language, branchAddress: branches.address, branchPhone: branches.phone,
      officerName: person(users), createdByName: person(creator), approvedByName: person(approver), disbursedByName: person(disburser),
    }).from(loans).innerJoin(products, eq(products.id, loans.productId)).innerJoin(branches, eq(branches.id, loans.branchId)).leftJoin(centres, eq(centres.id, loans.centreId))
      .leftJoin(clients, eq(clients.id, loans.clientId)).leftJoin(groups, eq(groups.id, loans.groupId)).leftJoin(users, eq(users.id, loans.officerId))
      .leftJoin(creator, eq(creator.id, loans.createdBy)).leftJoin(approver, eq(approver.id, loans.approvedBy)).leftJoin(disburser, eq(disburser.id, loans.disbursedBy)).where(eq(loans.id, id));
    if (!row) throw notFound();
    const { l, ...names } = row;
    assertBranch(me, l.branchId);
    const t = today();
    const saved = await this.db.select().from(installments).where(eq(installments.loanId, id)).orderBy(asc(installments.number));
    const schedule = saved.length ? saved.filter((s) => s.principal + s.interest > 0).map(({ loanId: _, ...s }) => s) : buildSchedule(l).map((s) => ({ id: s.number, number: s.number, dueOn: s.dueOn, principal: s.principal, interest: s.interest, principalPaid: 0, interestPaid: 0 }));
    const open = saved.filter((s) => s.principalPaid + s.interestPaid < s.principal + s.interest);
    const left = (s: (typeof saved)[number]) => s.principal + s.interest - s.principalPaid - s.interestPaid;
    const late = open.filter((s) => s.dueOn < t), due = open.filter((s) => s.dueOn <= t);
    const active = l.status === 'active';
    const allocations = l.type === 'group' ? await this.db.select({ clientId: clients.id, name: sql<string>`${clients.firstName} || ' ' || ${clients.lastName}`, code: clients.code, amount: loanAllocations.amount, purpose: loanAllocations.purpose })
      .from(loanAllocations).innerJoin(clients, eq(clients.id, loanAllocations.clientId)).where(eq(loanAllocations.loanId, id)).orderBy(asc(clients.firstName)) : [];
    const payments = await this.db.select({ id: repayments.id, receiptNo: repayments.receiptNo, amount: repayments.amount, principal: repayments.principal, interest: repayments.interest, fees: repayments.fees, isRecovery: repayments.isRecovery, paidOn: repayments.paidOn, daysLate: repayments.daysLate, method: repayments.method, reference: repayments.reference, notes: repayments.notes, reversedOn: repayments.reversedOn, reversalReason: repayments.reversalReason, receivedByName: person(users) })
      .from(repayments).leftJoin(users, eq(users.id, repayments.receivedBy)).where(eq(repayments.loanId, id)).orderBy(desc(repayments.id));
    const [writeOff] = await this.db.select().from(writeOffs).where(eq(writeOffs.loanId, id)).orderBy(desc(writeOffs.id)).limit(1);
    const people = await this.db.select({ id: guarantors.id, name: guarantors.name, nic: guarantors.nic, phone: guarantors.phone, address: guarantors.address, relationship: guarantors.relationship,
      others: sql<number>`(select count(*)::int from guarantors g2 join loans l2 on l2.id = g2.loan_id where g2.nic_key = guarantors.nic_key and l2.id <> guarantors.loan_id and l2.status in ('approved','active'))` }).from(guarantors).where(eq(guarantors.loanId, id)).orderBy(asc(guarantors.id));
    const feeRows = await this.db.select({ id: loanFees.id, amount: loanFees.amount, chargedOn: loanFees.chargedOn, reason: loanFees.reason, number: installments.number }).from(loanFees).leftJoin(installments, eq(installments.id, loanFees.installmentId)).where(and(eq(loanFees.loanId, id), sql`${loanFees.amount} <> 0`)).orderBy(asc(loanFees.id));
    const changes = await this.db.select({ id: reschedules.id, onDay: reschedules.onDay, reason: reschedules.reason, installments: reschedules.installments, firstDueOn: reschedules.firstDueOn, before: reschedules.before, byName: person(users) }).from(reschedules).leftJoin(users, eq(users.id, reschedules.createdBy)).where(eq(reschedules.loanId, id)).orderBy(asc(reschedules.id));
    const others = l.clientId ? await this.db.select({ id: loans.id, number: loans.number, outstanding: sql<number>`(${loans.principal} + ${loans.totalInterest} - ${loans.principalPaid} - ${loans.interestPaid})::float8` }).from(loans).where(and(eq(loans.clientId, l.clientId), eq(loans.status, 'active'), ne(loans.id, id))) : [];
    const [lender] = await this.db.select().from(company), monthly = monthlyPayment(buildSchedule(l), l.frequency, l.dailyDays), fee = active ? feesDue(l) : 0;
    return {
      ...l, ...names, lender, guarantors: people, fees: feeRows, reschedules: changes.map(({ before: _, ...c }) => c), signedSchedule: changes[0]?.before ?? schedule, otherLoans: others, monthlyPayment: monthly, monthLeft: monthLeft(l, monthly), feesDue: fee, recoverable: l.status === 'written_off' ? balanceOf(l) : 0,
      effectiveRateBps: l.effectiveRateBps ?? effectiveRateBps(l.principal - l.processingFee - l.insuranceFee, l.disbursedOn ?? l.plannedDisbursementOn, buildSchedule(l)), schedule, allocations, repayments: payments, writeOff: writeOff ?? null, netDisbursed: l.principal - l.processingFee - l.insuranceFee, isMine: l.createdBy === me.id,
      outstanding: active ? l.principal + l.totalInterest - l.principalPaid - l.interestPaid : 0, outstandingPrincipal: active ? l.principal - l.principalPaid : 0,
      overdue: active ? late.reduce((s, x) => s + left(x), 0) : 0, daysOverdue: active && late.length ? daysBetween(late[0].dueOn, t) : 0,
      dueNow: active ? (due.length ? due.reduce((s, x) => s + left(x), 0) : open[0] ? left(open[0]) : 0) + fee : 0, nextDueOn: active ? open.find((s) => s.dueOn >= t)?.dueOn ?? null : null,
    };
  }

  @Post() @Can('loans.create') create(@CurrentUser() me: Me, @Body() dto: CreateLoanDto) { return this.svc.create(me, dto); }
  @Post(':id/approve') @HttpCode(200) @Can('loans.approve') approve(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() d: DecisionDto) { return this.svc.decide(me, id, true, d.note); }
  @Post(':id/reject') @HttpCode(200) @Can('loans.approve') reject(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() d: ReasonDto) { return this.svc.decide(me, id, false, d.reason); }
  @Post(':id/cancel') @HttpCode(200) @Can('loans.create') cancel(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() d: ReasonDto) { return this.svc.cancel(me, id, d.reason); }
  @Post(':id/disburse') @HttpCode(200) @Can('loans.disburse') disburse(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() d: DisburseDto) { return this.svc.disburse(me, id, d); }
  @Put(':id/dates') @Can('loans.create', 'loans.disburse') dates(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() d: DatesDto) { return this.svc.changeDates(me, id, d); }
  @Post(':id/reschedule') @HttpCode(200) @Can('loans.approve') reschedule(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() d: RescheduleDto) { return this.svc.reschedule(me, id, d); }
  @Post(':id/waive-fees') @HttpCode(200) @Can('loans.approve') waive(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() d: WaiveDto) { return this.svc.waiveFees(me, id, d.amount, d.reason); }
  @Post(':id/guarantors') @Can('loans.create') addGuarantor(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() d: GuarantorDto) { return this.svc.addGuarantor(me, id, d); }
  @Delete(':id/guarantors/:gid') @Can('loans.create') removeGuarantor(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Param('gid', IdPipe) gid: number) { return this.svc.removeGuarantor(me, id, gid); }
  @Post(':id/write-off') @Can('writeoffs.request') writeOff(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() d: ReasonDto) { return this.svc.requestWriteOff(me, id, d.reason); }
}

@ApiTags('repayments')
@Controller('repayments')
export class RepaymentsController {
  constructor(@Inject(DB) private db: Db, private svc: LoansService) {}
  @Get()
  async list(@CurrentUser() me: Me, @Query() q: RepaymentQuery) {
    const scope = branchScope(me, q.branchId);
    const where = and(scope ? eq(repayments.branchId, scope) : undefined, q.centreId ? eq(repayments.centreId, q.centreId) : undefined, q.from ? sql`${repayments.paidOn} >= ${q.from}` : undefined, q.to ? sql`${repayments.paidOn} <= ${q.to}` : undefined,
      q.q ? or(ilike(repayments.receiptNo, like(q.q)), ilike(loans.number, like(q.q)), sql`${borrower} ilike ${like(q.q)}`) : undefined);
    const items = await this.db.select({ id: repayments.id, receiptNo: repayments.receiptNo, loanId: loans.id, loanNumber: loans.number, borrower, centreName: centres.name, amount: repayments.amount, paidOn: repayments.paidOn, daysLate: repayments.daysLate, method: repayments.method, reversedOn: repayments.reversedOn, receivedByName: person(users) })
      .from(repayments).innerJoin(loans, eq(loans.id, repayments.loanId)).leftJoin(clients, eq(clients.id, loans.clientId)).leftJoin(groups, eq(groups.id, loans.groupId)).leftJoin(centres, eq(centres.id, repayments.centreId)).leftJoin(users, eq(users.id, repayments.receivedBy))
      .where(where).orderBy(desc(repayments.id)).limit(q.pageSize).offset((q.page - 1) * q.pageSize);
    const [{ total }] = await this.db.select({ total: count() }).from(repayments).innerJoin(loans, eq(loans.id, repayments.loanId)).leftJoin(clients, eq(clients.id, loans.clientId)).leftJoin(groups, eq(groups.id, loans.groupId)).where(where);
    return { items, total, page: q.page, pageSize: q.pageSize };
  }
  /** Everything printed on a receipt. */
  @Get(':id')
  async receipt(@CurrentUser() me: Me, @Param('id', IdPipe) id: number) {
    const [r] = await this.db.select({ r: repayments, loanNumber: loans.number, borrower, branchName: branches.name, branchPhone: branches.phone, branchAddress: branches.address, centreName: centres.name, receivedByName: person(users), language: clients.language, companyName: sql<string>`(select name from company)`,
      outstanding: sql<number>`(${loans.principal} + ${loans.totalInterest} - ${loans.principalPaid} - ${loans.interestPaid} + case when ${loans.status} = 'written_off' then 0 else ${loans.feesCharged} - ${loans.feesPaid} end)::float8` })
      .from(repayments).innerJoin(loans, eq(loans.id, repayments.loanId)).innerJoin(branches, eq(branches.id, repayments.branchId)).leftJoin(clients, eq(clients.id, loans.clientId)).leftJoin(groups, eq(groups.id, loans.groupId)).leftJoin(centres, eq(centres.id, repayments.centreId)).leftJoin(users, eq(users.id, repayments.receivedBy)).where(eq(repayments.id, id));
    if (!r) throw notFound();
    assertBranch(me, r.r.branchId);
    const { r: x, ...rest } = r;
    return { id: x.id, loanId: x.loanId, receiptNo: x.receiptNo, amount: x.amount, principal: x.principal, interest: x.interest, fees: x.fees, paidOn: x.paidOn, method: x.method, reference: x.reference, reversedOn: x.reversedOn, ...rest };
  }
  @Post() @Can('repayments.create') create(@CurrentUser() me: Me, @Body() dto: RepaymentDto) { return this.svc.repay(me, dto); }
  @Post(':id/reverse') @HttpCode(200) @Can('repayments.reverse') reverse(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() d: ReasonDto) { return this.svc.reverse(me, id, d.reason); }
}

@ApiTags('write-offs')
@Controller('write-offs')
export class WriteOffsController {
  constructor(@Inject(DB) private db: Db, private svc: LoansService) {}
  @Get() @Can('writeoffs.request', 'writeoffs.approve', 'reports.read')
  async list(@CurrentUser() me: Me) {
    const scope = branchScope(me);
    return this.db.select({ id: writeOffs.id, loanId: loans.id, loanNumber: loans.number, borrower, amount: writeOffs.amount, reason: writeOffs.reason, status: writeOffs.status, requestedOn: writeOffs.requestedOn, decidedOn: writeOffs.decidedOn, requestedByName: person(users), isMine: sql<boolean>`${writeOffs.requestedBy} = ${me.id}` })
      .from(writeOffs).innerJoin(loans, eq(loans.id, writeOffs.loanId)).leftJoin(clients, eq(clients.id, loans.clientId)).leftJoin(groups, eq(groups.id, loans.groupId)).leftJoin(users, eq(users.id, writeOffs.requestedBy))
      .where(scope ? eq(loans.branchId, scope) : undefined).orderBy(sql`${writeOffs.status} = 'pending' desc`, desc(writeOffs.id)).limit(200);
  }
  @Post(':id/approve') @HttpCode(200) @Can('writeoffs.approve') approve(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() d: DecisionDto) { return this.svc.decideWriteOff(me, id, true, d.note); }
  @Post(':id/reject') @HttpCode(200) @Can('writeoffs.approve') reject(@CurrentUser() me: Me, @Param('id', IdPipe) id: number, @Body() d: ReasonDto) { return this.svc.decideWriteOff(me, id, false, d.reason); }
}
