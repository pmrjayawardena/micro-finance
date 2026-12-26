import { sql } from 'drizzle-orm';
import {
  bigint, boolean, check, customType, date, doublePrecision, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex,
} from 'drizzle-orm/pg-core';

/**
 * Money is always stored as an integer number of cents. Interest and fee rates are
 * stored in basis points (15% = 1500). Business dates are plain calendar dates in
 * Asia/Colombo; timestamps are UTC.
 */
const id = () => integer('id').primaryKey().generatedAlwaysAsIdentity();
const cents = (name: string) => bigint(name, { mode: 'number' });
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const bytes = customType<{ data: Buffer }>({ dataType: () => 'bytea', fromDriver: (v) => Buffer.from(v as Uint8Array) });
const day = (name: string) => date(name, { mode: 'string' });

export const roleEnum = pgEnum('role', ['admin', 'manager', 'loan_officer', 'field_officer', 'accountant']);
export const languageEnum = pgEnum('language', ['en', 'si', 'ta']);
export const frequencyEnum = pgEnum('frequency', ['daily', 'weekly', 'biweekly', 'monthly']);
export const interestTypeEnum = pgEnum('interest_type', ['flat', 'reducing_balance']);
export const loanStatusEnum = pgEnum('loan_status', ['pending', 'approved', 'rejected', 'cancelled', 'active', 'closed', 'written_off']);
export const paymentMethodEnum = pgEnum('payment_method', ['cash', 'bank_transfer', 'cheque', 'mobile_money', 'digital_wallet']);
export const weekdayEnum = pgEnum('weekday', ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']);

export const branches = pgTable('branches', {
  id: id(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  address: text('address'),
  province: text('province'),
  district: text('district'),
  city: text('city'),
  phone: text('phone'),
  email: text('email'),
  managerName: text('manager_name'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
});

export const users = pgTable('users', {
  id: id(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull(),
  phone: text('phone'),
  address: text('address'),
  employeeId: text('employee_id'),
  department: text('department'),
  joiningDate: day('joining_date'),
  role: roleEnum('role').notNull(),
  branchId: integer('branch_id').references(() => branches.id),
  language: languageEnum('language').notNull().default('en'),
  isActive: boolean('is_active').notNull().default(true),
  mustChangePassword: boolean('must_change_password').notNull().default(true),
  failedLogins: integer('failed_logins').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  /** Two-step sign-in. The secret is set when setup starts and counts only once totpEnabledAt is set. */
  totpSecret: text('totp_secret'),
  totpEnabledAt: timestamp('totp_enabled_at', { withTimezone: true }),
  /** The last code used, so a code seen over someone's shoulder cannot be used again. */
  totpLastStep: bigint('totp_last_step', { mode: 'number' }),
  recoveryCodes: jsonb('recovery_codes').$type<string[]>().notNull().default([]),
  createdAt: createdAt(),
});

export const sessions = pgTable('sessions', {
  tokenHash: text('token_hash').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: createdAt(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ip: text('ip'),
  userAgent: text('user_agent'),
}, (t) => [index('sessions_user_idx').on(t.userId)]);

export const centres = pgTable('centres', {
  id: id(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  branchId: integer('branch_id').notNull().references(() => branches.id),
  officerId: integer('officer_id').references(() => users.id),
  /** Runs the meeting when the officer in charge is away. */
  backupOfficerId: integer('backup_officer_id').references(() => users.id),
  description: text('description'),
  meetingFrequency: frequencyEnum('meeting_frequency').notNull().default('weekly'),
  meetingDay: weekdayEnum('meeting_day').notNull().default('monday'),
  meetingTime: text('meeting_time').notNull().default('10:00'),
  meetingMinutes: integer('meeting_minutes').notNull().default(60),
  venue: text('venue'),
  latitude: doublePrecision('latitude'),
  longitude: doublePrecision('longitude'),
  isActive: boolean('is_active').notNull().default(true),
  /** Takes no new members or loans for now; meetings and collections go on. */
  suspended: boolean('suspended').notNull().default(false),
  createdAt: createdAt(),
}, (t) => [index('centres_branch_idx').on(t.branchId)]);

export const clients = pgTable('clients', {
  id: id(),
  code: text('code').notNull().unique(),
  branchId: integer('branch_id').notNull().references(() => branches.id),
  centreId: integer('centre_id').references(() => centres.id),
  nic: text('nic').notNull(),
  /** Old 9-digit NICs are converted to the 12-digit form here, so one person cannot be registered under both. */
  nicKey: text('nic_key').notNull().unique(),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull(),
  phone: text('phone').notNull(),
  email: text('email'),
  birthDate: day('birth_date'),
  gender: text('gender'),
  address: text('address'),
  city: text('city'),
  district: text('district'),
  occupation: text('occupation'),
  monthlyIncome: cents('monthly_income'),
  language: languageEnum('language').notNull().default('si'),
  status: text('status', { enum: ['active', 'inactive', 'blacklisted'] }).notNull().default('active'),
  smsOptIn: boolean('sms_opt_in').notNull().default(true),
  /** When the client was told how their personal details are used. */
  privacyNoticeOn: day('privacy_notice_on'),
  createdBy: integer('created_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index('clients_branch_idx').on(t.branchId), index('clients_centre_idx').on(t.centreId)]);

export const groups = pgTable('groups', {
  id: id(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  centreId: integer('centre_id').notNull().references(() => centres.id),
  leaderId: integer('leader_id').references(() => clients.id),
  maxMembers: integer('max_members').notNull().default(5),
  status: text('status', { enum: ['forming', 'active', 'inactive', 'dissolved'] }).notNull().default('active'),
  description: text('description'),
  /** Only when the group also meets on its own, apart from the centre. */
  meetingDay: weekdayEnum('meeting_day'),
  meetingTime: text('meeting_time'),
  venue: text('venue'),
  formedOn: day('formed_on').notNull(),
  createdAt: createdAt(),
}, (t) => [index('groups_centre_idx').on(t.centreId)]);

export const groupMembers = pgTable('group_members', {
  groupId: integer('group_id').notNull().references(() => groups.id, { onDelete: 'cascade' }),
  clientId: integer('client_id').notNull().references(() => clients.id),
  joinedOn: day('joined_on'),
}, (t) => [primaryKey({ columns: [t.groupId, t.clientId] }), uniqueIndex('group_members_client_uq').on(t.clientId)]);

export type RateTier = { minAmount: number; maxAmount: number; rateBps: number; description?: string };

export const products = pgTable('loan_products', {
  id: id(),
  name: text('name').notNull().unique(),
  description: text('description'),
  minAmount: cents('min_amount').notNull(),
  maxAmount: cents('max_amount').notNull(),
  rateBps: integer('rate_bps').notNull(),
  tiers: jsonb('tiers').$type<RateTier[]>().notNull().default([]),
  interestType: interestTypeEnum('interest_type').notNull(),
  termMonths: integer('term_months').notNull(),
  /** The exact number of installments, when the length is set that way instead of in months. */
  termCount: integer('term_count'),
  /** What the rate is for: a year, a month, or the whole loan whatever its length. */
  rateBasis: text('rate_basis', { enum: ['year', 'month', 'loan'] }).notNull().default('year'),
  /** Collecting days in a week for daily loans: 6 leaves out Sunday, 5 the weekend. */
  dailyDays: integer('daily_days').notNull().default(6),
  frequency: frequencyEnum('frequency').notNull(),
  processingFeeBps: integer('processing_fee_bps').notNull().default(0),
  insuranceFeeBps: integer('insurance_fee_bps').notNull().default(0),
  /** Charged once per missed installment, after the days of grace. */
  lateFeeFixed: cents('late_fee_fixed').notNull().default(0),
  lateFeeBps: integer('late_fee_bps').notNull().default(0),
  graceDays: integer('grace_days').notNull().default(0),
  guarantorsRequired: integer('guarantors_required').notNull().default(0),
  requiresCollateral: boolean('requires_collateral').notNull().default(false),
  allowsGroupLending: boolean('allows_group_lending').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: createdAt(),
}, (t) => [check('product_amounts', sql`${t.minAmount} > 0 and ${t.maxAmount} >= ${t.minAmount}`), check('product_rate', sql`${t.rateBps} >= 0`)]);

export const loans = pgTable('loans', {
  id: id(),
  number: text('number').notNull().unique(),
  type: text('type', { enum: ['individual', 'group'] }).notNull(),
  clientId: integer('client_id').references(() => clients.id),
  groupId: integer('group_id').references(() => groups.id),
  centreId: integer('centre_id').references(() => centres.id),
  branchId: integer('branch_id').notNull().references(() => branches.id),
  productId: integer('product_id').notNull().references(() => products.id),
  officerId: integer('officer_id').references(() => users.id),
  purpose: text('purpose'),
  collateral: text('collateral'),
  principal: cents('principal').notNull(),
  rateBps: integer('rate_bps').notNull(),
  /** The product's own rate for this amount on the day of applying. Differs from rateBps when another rate was agreed. */
  standardRateBps: integer('standard_rate_bps'),
  interestType: interestTypeEnum('interest_type').notNull(),
  termMonths: integer('term_months').notNull(),
  /** The exact number of installments, when the length is set that way instead of in months. */
  termCount: integer('term_count'),
  /** What the rate is for: a year, a month, or the whole loan whatever its length. */
  rateBasis: text('rate_basis', { enum: ['year', 'month', 'loan'] }).notNull().default('year'),
  /** Collecting days in a week for daily loans: 6 leaves out Sunday, 5 the weekend. */
  dailyDays: integer('daily_days').notNull().default(6),
  frequency: frequencyEnum('frequency').notNull(),
  totalInterest: cents('total_interest').notNull(),
  processingFee: cents('processing_fee').notNull(),
  insuranceFee: cents('insurance_fee').notNull(),
  principalPaid: cents('principal_paid').notNull().default(0),
  interestPaid: cents('interest_paid').notNull().default(0),
  lateFeeFixed: cents('late_fee_fixed').notNull().default(0),
  lateFeeBps: integer('late_fee_bps').notNull().default(0),
  graceDays: integer('grace_days').notNull().default(0),
  guarantorsRequired: integer('guarantors_required').notNull().default(0),
  feesCharged: cents('fees_charged').notNull().default(0),
  feesPaid: cents('fees_paid').notNull().default(0),
  /** Yearly cost to the borrower including fees taken at pay-out, as told to them when they signed. */
  effectiveRateBps: integer('effective_rate_bps'),
  /** What the borrower said about their month, checked before approval. */
  income: cents('income'),
  expenses: cents('expenses'),
  otherPayments: cents('other_payments'),
  agreementSignedOn: day('agreement_signed_on'),
  rescheduledOn: day('rescheduled_on'),
  status: loanStatusEnum('status').notNull().default('pending'),
  appliedOn: day('applied_on').notNull(),
  plannedDisbursementOn: day('planned_disbursement_on').notNull(),
  firstRepaymentOn: day('first_repayment_on').notNull(),
  approvedOn: day('approved_on'),
  disbursedOn: day('disbursed_on'),
  disbursementMethod: paymentMethodEnum('disbursement_method'),
  closedOn: day('closed_on'),
  decisionNote: text('decision_note'),
  createdBy: integer('created_by').notNull().references(() => users.id),
  approvedBy: integer('approved_by').references(() => users.id),
  disbursedBy: integer('disbursed_by').references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index('loans_status_idx').on(t.status), index('loans_branch_idx').on(t.branchId), index('loans_client_idx').on(t.clientId),
  index('loans_group_idx').on(t.groupId), index('loans_centre_idx').on(t.centreId),
  check('loan_principal', sql`${t.principal} > 0`),
  check('loan_paid', sql`${t.principalPaid} between 0 and ${t.principal} and ${t.interestPaid} between 0 and ${t.totalInterest}`),
  check('loan_fees_paid', sql`${t.feesPaid} between 0 and ${t.feesCharged}`),
  check('loan_borrower', sql`(${t.type} = 'individual' and ${t.clientId} is not null and ${t.groupId} is null) or (${t.type} = 'group' and ${t.groupId} is not null and ${t.clientId} is null)`),
]);

export const loanAllocations = pgTable('loan_allocations', {
  loanId: integer('loan_id').notNull().references(() => loans.id, { onDelete: 'cascade' }),
  clientId: integer('client_id').notNull().references(() => clients.id),
  amount: cents('amount').notNull(),
  purpose: text('purpose'),
}, (t) => [primaryKey({ columns: [t.loanId, t.clientId] })]);

export const installments = pgTable('installments', {
  id: id(),
  loanId: integer('loan_id').notNull().references(() => loans.id, { onDelete: 'cascade' }),
  number: integer('number').notNull(),
  dueOn: day('due_on').notNull(),
  principal: cents('principal').notNull(),
  interest: cents('interest').notNull(),
  principalPaid: cents('principal_paid').notNull().default(0),
  interestPaid: cents('interest_paid').notNull().default(0),
}, (t) => [
  uniqueIndex('installments_loan_number_uq').on(t.loanId, t.number), index('installments_due_idx').on(t.dueOn),
  check('installment_paid', sql`${t.principalPaid} between 0 and ${t.principal} and ${t.interestPaid} between 0 and ${t.interest}`),
]);

export const meetings = pgTable('meetings', {
  id: id(),
  code: text('code').notNull().unique(),
  centreId: integer('centre_id').notNull().references(() => centres.id),
  heldOn: day('held_on').notNull(),
  startTime: text('start_time').notNull(),
  endTime: text('end_time'),
  status: text('status', { enum: ['scheduled', 'completed', 'cancelled'] }).notNull().default('scheduled'),
  /** Who is meant to run it, and where, when it differs from the centre's usual officer and venue. */
  officerId: integer('officer_id').references(() => users.id),
  venue: text('venue'),
  conductedBy: integer('conducted_by').references(() => users.id),
  notes: text('notes'),
  issues: text('issues'),
  latitude: doublePrecision('latitude'),
  longitude: doublePrecision('longitude'),
  accuracy: doublePrecision('accuracy'),
  distanceMetres: integer('distance_metres'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('meetings_centre_day_uq').on(t.centreId, t.heldOn).where(sql`${t.status} <> 'cancelled'`), index('meetings_day_idx').on(t.heldOn)]);

export const attendance = pgTable('attendance', {
  meetingId: integer('meeting_id').notNull().references(() => meetings.id, { onDelete: 'cascade' }),
  clientId: integer('client_id').notNull().references(() => clients.id),
  status: text('status', { enum: ['present', 'late', 'absent'] }).notNull(),
  arrivedAt: text('arrived_at'),
  note: text('note'),
}, (t) => [primaryKey({ columns: [t.meetingId, t.clientId] })]);

export const repayments = pgTable('repayments', {
  id: id(),
  receiptNo: text('receipt_no').notNull().unique(),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  loanId: integer('loan_id').notNull().references(() => loans.id),
  branchId: integer('branch_id').notNull().references(() => branches.id),
  centreId: integer('centre_id').references(() => centres.id),
  meetingId: integer('meeting_id').references(() => meetings.id),
  amount: cents('amount').notNull(),
  principal: cents('principal').notNull(),
  interest: cents('interest').notNull(),
  fees: cents('fees').notNull().default(0),
  /** Money received after the loan was written off. */
  isRecovery: boolean('is_recovery').notNull().default(false),
  paidOn: day('paid_on').notNull(),
  daysLate: integer('days_late').notNull().default(0),
  method: paymentMethodEnum('method').notNull(),
  reference: text('reference'),
  notes: text('notes'),
  receivedBy: integer('received_by').notNull().references(() => users.id),
  reversedAt: timestamp('reversed_at', { withTimezone: true }),
  reversedOn: day('reversed_on'),
  reversedBy: integer('reversed_by').references(() => users.id),
  reversalReason: text('reversal_reason'),
  createdAt: createdAt(),
}, (t) => [
  index('repayments_loan_idx').on(t.loanId), index('repayments_day_idx').on(t.paidOn),
  check('repayment_amount', sql`${t.amount} > 0 and ${t.amount} = ${t.principal} + ${t.interest} + ${t.fees}`),
]);

export const repaymentAllocations = pgTable('repayment_allocations', {
  repaymentId: integer('repayment_id').notNull().references(() => repayments.id),
  installmentId: integer('installment_id').notNull().references(() => installments.id),
  principal: cents('principal').notNull(),
  interest: cents('interest').notNull(),
}, (t) => [primaryKey({ columns: [t.repaymentId, t.installmentId] }), index('allocations_installment_idx').on(t.installmentId)]);

export const writeOffs = pgTable('write_offs', {
  id: id(),
  loanId: integer('loan_id').notNull().references(() => loans.id),
  amount: cents('amount').notNull(),
  reason: text('reason').notNull(),
  status: text('status', { enum: ['pending', 'approved', 'rejected'] }).notNull().default('pending'),
  requestedBy: integer('requested_by').notNull().references(() => users.id),
  requestedOn: day('requested_on').notNull(),
  decidedBy: integer('decided_by').references(() => users.id),
  decidedOn: day('decided_on'),
  decisionNote: text('decision_note'),
}, (t) => [uniqueIndex('write_offs_open_uq').on(t.loanId).where(sql`${t.status} = 'pending'`)]);

export const accounts = pgTable('gl_accounts', {
  id: id(),
  code: text('code').notNull().unique(),
  /** Stable key used by automatic postings and for translating the name in the web app. */
  key: text('key').unique(),
  name: text('name').notNull(),
  type: text('type', { enum: ['asset', 'liability', 'equity', 'income', 'expense'] }).notNull(),
});

export const journals = pgTable('journal_entries', {
  id: id(),
  postedOn: day('posted_on').notNull(),
  description: text('description').notNull(),
  kind: text('kind', { enum: ['disbursement', 'repayment', 'reversal', 'write_off', 'recovery', 'manual'] }).notNull(),
  reference: text('reference'),
  branchId: integer('branch_id').references(() => branches.id),
  createdBy: integer('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index('journal_day_idx').on(t.postedOn)]);

/** One row. No ledger entry may be dated on or before `closedThrough`. */
export const books = pgTable('books', {
  id: integer('id').primaryKey().default(1),
  closedThrough: day('closed_through'),
}, (t) => [check('books_single_row', sql`${t.id} = 1`)]);

export const journalLines = pgTable('journal_lines', {
  id: id(),
  journalId: integer('journal_id').notNull().references(() => journals.id),
  accountId: integer('account_id').notNull().references(() => accounts.id),
  debit: cents('debit').notNull().default(0),
  credit: cents('credit').notNull().default(0),
}, (t) => [
  index('journal_lines_journal_idx').on(t.journalId), index('journal_lines_account_idx').on(t.accountId),
  check('journal_line_side', sql`(${t.debit} > 0 and ${t.credit} = 0) or (${t.credit} > 0 and ${t.debit} = 0)`),
]);

/** Month-end figures brought in from the head office Excel sheet. */
export const centreSnapshots = pgTable('centre_snapshots', {
  id: id(),
  centreId: integer('centre_id').notNull().references(() => centres.id, { onDelete: 'cascade' }),
  reportOn: day('report_on').notNull(),
  openingBalance: cents('opening_balance').notNull().default(0),
  closingBalance: cents('closing_balance').notNull().default(0),
  collectionTotal: cents('collection_total').notNull().default(0),
  disbursedSmall: cents('disbursed_small').notNull().default(0),
  disbursedLarge: cents('disbursed_large').notNull().default(0),
  withInterest: cents('with_interest').notNull().default(0),
  writeOffOutstanding: cents('write_off_outstanding').notNull().default(0),
  writeOffLoan: cents('write_off_loan').notNull().default(0),
  excessCollection: cents('excess_collection').notNull().default(0),
  daily: jsonb('daily').$type<Record<string, number>>().notNull().default({}),
}, (t) => [uniqueIndex('centre_snapshots_uq').on(t.centreId, t.reportOn)]);

export const auditLog = pgTable('audit_log', {
  id: id(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  userId: integer('user_id').references(() => users.id),
  action: text('action').notNull(),
  entity: text('entity').notNull(),
  entityId: text('entity_id'),
  data: jsonb('data'),
}, (t) => [index('audit_at_idx').on(t.at), index('audit_entity_idx').on(t.entity, t.entityId)]);

/** Late fees charged (positive) and forgiven (negative). Loans carry the running totals. */
export const loanFees = pgTable('loan_fees', {
  id: id(),
  loanId: integer('loan_id').notNull().references(() => loans.id, { onDelete: 'cascade' }),
  installmentId: integer('installment_id').references(() => installments.id, { onDelete: 'set null' }),
  amount: cents('amount').notNull(),
  chargedOn: day('charged_on').notNull(),
  reason: text('reason'),
  createdBy: integer('created_by').references(() => users.id),
}, (t) => [uniqueIndex('loan_fees_installment_uq').on(t.installmentId), index('loan_fees_loan_idx').on(t.loanId)]);

export const guarantors = pgTable('guarantors', {
  id: id(),
  loanId: integer('loan_id').notNull().references(() => loans.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  nic: text('nic').notNull(),
  nicKey: text('nic_key').notNull(),
  phone: text('phone').notNull(),
  address: text('address'),
  relationship: text('relationship'),
}, (t) => [uniqueIndex('guarantors_loan_nic_uq').on(t.loanId, t.nicKey), index('guarantors_nic_idx').on(t.nicKey)]);

export type OldSchedule = { number: number; dueOn: string; principal: number; interest: number; principalPaid: number; interestPaid: number }[];
export const reschedules = pgTable('loan_reschedules', {
  id: id(),
  loanId: integer('loan_id').notNull().references(() => loans.id, { onDelete: 'cascade' }),
  onDay: day('on_day').notNull(),
  reason: text('reason').notNull(),
  installments: integer('installments').notNull(),
  firstDueOn: day('first_due_on').notNull(),
  before: jsonb('before').$type<OldSchedule>().notNull(),
  createdBy: integer('created_by').notNull().references(() => users.id),
}, (t) => [index('reschedules_loan_idx').on(t.loanId)]);

export const documents = pgTable('documents', {
  id: id(),
  clientId: integer('client_id').references(() => clients.id),
  loanId: integer('loan_id').references(() => loans.id),
  meetingId: integer('meeting_id').references(() => meetings.id),
  kind: text('kind').notNull(),
  name: text('name').notNull(),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
  data: bytes('data').notNull(),
  uploadedBy: integer('uploaded_by').notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index('documents_client_idx').on(t.clientId), index('documents_loan_idx').on(t.loanId), index('documents_meeting_idx').on(t.meetingId), check('document_owner', sql`num_nonnulls(${t.clientId}, ${t.loanId}, ${t.meetingId}) = 1`)]);

export const complaints = pgTable('complaints', {
  id: id(),
  code: text('code').notNull().unique(),
  branchId: integer('branch_id').notNull().references(() => branches.id),
  clientId: integer('client_id').references(() => clients.id),
  complainant: text('complainant').notNull(),
  phone: text('phone'),
  receivedOn: day('received_on').notNull(),
  topic: text('topic').notNull(),
  details: text('details').notNull(),
  status: text('status', { enum: ['open', 'resolved'] }).notNull().default('open'),
  resolution: text('resolution'),
  resolvedOn: day('resolved_on'),
  resolvedBy: integer('resolved_by').references(() => users.id),
  createdBy: integer('created_by').notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index('complaints_branch_idx').on(t.branchId)]);

/** Cash an officer handed in for a day, counted by someone else. */
export const cashCounts = pgTable('cash_counts', {
  id: id(),
  officerId: integer('officer_id').notNull().references(() => users.id),
  day: day('day').notNull(),
  expected: cents('expected').notNull(),
  counted: cents('counted').notNull(),
  note: text('note'),
  countedBy: integer('counted_by').notNull().references(() => users.id),
  countedAt: timestamp('counted_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex('cash_counts_uq').on(t.officerId, t.day)]);

export const messagesOut = pgTable('messages_out', {
  id: id(),
  dedupeKey: text('dedupe_key').notNull().unique(),
  clientId: integer('client_id').references(() => clients.id),
  loanId: integer('loan_id').references(() => loans.id),
  phone: text('phone').notNull(),
  kind: text('kind', { enum: ['receipt', 'paid_out', 'due_soon', 'late'] }).notNull(),
  body: text('body').notNull(),
  status: text('status', { enum: ['queued', 'sending', 'sent', 'failed'] }).notNull().default('queued'),
  attempts: integer('attempts').notNull().default(0),
  error: text('error'),
  nextTryAt: timestamp('next_try_at', { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
  sentAt: timestamp('sent_at', { withTimezone: true }),
}, (t) => [index('messages_status_idx').on(t.status, t.nextTryAt)]);

/** One row: who the lender is, as printed on agreements, receipts and messages. */
export const company = pgTable('company', {
  id: integer('id').primaryKey().default(1),
  name: text('name').notNull(),
  registrationNo: text('registration_no'),
  licenceNo: text('licence_no'),
  address: text('address'),
  phone: text('phone'),
  reminderDays: integer('reminder_days').notNull().default(1),
}, (t) => [check('company_single_row', sql`${t.id} = 1`)]);
