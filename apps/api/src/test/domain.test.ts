import assert from 'node:assert/strict';
import { test } from 'node:test';
import { effectiveRateBps } from '../domain/schedule';
import { codeAt } from '../domain/totp';
import { addMonths, daysBetween, today } from '../domain/dates';
import { distanceMetres } from '../domain/geo';
import { parseNic, normalisePhone } from '../domain/nic';
import { allocatePayment, buildSchedule, dueDates, installmentCount, rateForAmount, totalInterest, type LoanTerms } from '../domain/schedule';

const terms = (o: Partial<LoanTerms> = {}): LoanTerms => ({ principal: 5_000_000, rateBps: 1800, termMonths: 12, frequency: 'monthly', interestType: 'flat', firstRepaymentOn: '2026-01-31', ...o });

test('every schedule adds up exactly, for thousands of combinations', () => {
  for (const interestType of ['flat', 'reducing_balance'] as const) for (const frequency of ['weekly', 'biweekly', 'monthly'] as const)
    for (const termMonths of [1, 3, 6, 12, 18, 24, 60]) for (const rateBps of [0, 1, 1000, 1650, 3600, 20_000]) for (const principal of [100, 5003, 100_000, 1_234_567, 5_000_000, 20_000_000_00]) {
      const t = terms({ interestType, frequency, termMonths, rateBps, principal }), s = buildSchedule(t), at = JSON.stringify(t);
      assert.equal(s.length, installmentCount(termMonths, frequency), at);
      assert.equal(s.reduce((a, r) => a + r.principal, 0), principal, at);
      assert.equal(s.at(-1)!.balance, 0, at);
      assert.ok(s.every((r) => r.principal >= 0 && r.interest >= 0 && Number.isInteger(r.principal) && Number.isInteger(r.interest) && r.total === r.principal + r.interest), at);
      if (interestType === 'flat') assert.equal(s.reduce((a, r) => a + r.interest, 0), Math.round((principal * rateBps * termMonths) / 120_000), at);
    }
});
test('flat loan: Rs 50,000 at 18% for 12 months', () => {
  const s = buildSchedule(terms());
  assert.equal(s[0].total, 491_700); // Rs 59,000 / 12 = 4,916.67, rounded up to 4,917
  assert.equal(s.reduce((a, r) => a + r.total, 0), 5_900_000);
});
test('reducing balance matches the standard formula', () => {
  const s = buildSchedule(terms({ interestType: 'reducing_balance', rateBps: 1200, principal: 10_000_000 }));
  assert.equal(s[0].total, 888_500); // textbook EMI 8,884.88, rounded up to a rupee
  assert.equal(s[0].interest, 100_000);
});
test('a weekly loan has weekly installments', () => {
  const s = buildSchedule(terms({ frequency: 'weekly', firstRepaymentOn: '2026-03-02' }));
  assert.equal(s.length, 52); assert.equal(s[1].dueOn, '2026-03-09');
});
test('monthly due dates stay at month end', () => assert.deepEqual(buildSchedule(terms({ termMonths: 3 })).map((r) => r.dueOn), ['2026-01-31', '2026-02-28', '2026-03-31']));
test('payment covers the oldest installment first, interest before principal', () => {
  const row = (number: number, principalPaid = 0, interestPaid = 0) => ({ id: number, number, dueOn: '2026-01-01', principal: 1000, interest: 200, principalPaid, interestPaid });
  assert.deepEqual(allocatePayment([row(2), row(1, 0, 50)], 1400), { allocations: [{ installmentId: 1, principal: 1000, interest: 150 }, { installmentId: 2, principal: 50, interest: 200 }], unallocated: 0 });
  assert.equal(allocatePayment([row(1)], 1500).unallocated, 300);
});
test('interest tiers', () => {
  const p = { rateBps: 1800, tiers: [{ minAmount: 1, maxAmount: 100, rateBps: 1500 }] };
  assert.equal(rateForAmount(p, 100), 1500); assert.equal(rateForAmount(p, 101), 1800);
});
test('NIC: old and new numbers for one person match', () => {
  assert.deepEqual(parseNic('856234567v'), { key: '198562304567', birthDate: '1985-05-02', gender: 'female' });
  assert.equal(parseNic('198562304567')!.key, parseNic('856234567V')!.key);
  for (const bad of ['', '12345', '199099912345', '189012345678', '85623456A7']) assert.equal(parseNic(bad), null, bad);
});
test('phone numbers', () => { assert.equal(normalisePhone('+94 71 234 5678'), '0712345678'); assert.equal(normalisePhone('12345'), null); });
test('business date is Sri Lankan, not UTC', () => assert.equal(today(new Date('2026-01-01T19:00:00Z')), '2026-01-02'));
test('dates', () => { assert.equal(addMonths('2027-12-31', 2), '2028-02-29'); assert.equal(daysBetween('2026-02-28', '2026-03-01'), 1); });
test('GPS distance', () => { const d = distanceMetres({ lat: 6.9271, lng: 79.8612 }, { lat: 7.2906, lng: 80.6337 }); assert.ok(d > 93_000 && d < 96_000, String(d)); });

test('one-time codes match the published RFC 6238 examples', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; for (const [t, code] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [2000000000, '279037']] as const) assert.equal(codeAt(secret, Math.floor(t / 30)), code);
});
test('effective yearly rate', () => {
  assert.equal(effectiveRateBps(100_000, '2026-01-01', [{ dueOn: '2027-01-01', principal: 100_000, interest: 20_000 }]), 2000);
  assert.ok(Math.abs(effectiveRateBps(98_000, '2026-01-01', [{ dueOn: '2027-01-01', principal: 100_000, interest: 20_000 }])! - 2245) <= 1); assert.equal(effectiveRateBps(0, '2026-01-01', []), null);
});

test('length and rate can be set in every way a lender asks for', () => {
  const sum = (t: LoanTerms) => totalInterest(buildSchedule(t)), base = { interestType: 'flat' as const, principal: 2_000_000, firstRepaymentOn: '2026-01-05' };
  // The client's own terms: 32.3% for the whole loan, whatever its length.
  for (const [frequency, termCount] of [['weekly', 20], ['weekly', 24], ['daily', 100], ['monthly', 6]] as const) {
    const s = buildSchedule(terms({ ...base, frequency, termCount, rateBps: 3230, rateBasis: 'loan' })); assert.equal(s.length, termCount); assert.equal(totalInterest(s), 646_000); assert.equal(s.reduce((n, r) => n + r.principal, 0), 2_000_000);
  }
  assert.equal(buildSchedule(terms({ ...base, principal: 1_000_000, frequency: 'weekly', termCount: 24, rateBps: 3200, rateBasis: 'loan' }))[0].total, 55_000);
  assert.equal(sum(terms({ ...base, frequency: 'monthly', termMonths: 6, rateBps: 300, rateBasis: 'month' })), sum(terms({ ...base, frequency: 'monthly', termMonths: 6, rateBps: 3600 })));
  assert.equal(sum(terms({ ...base, frequency: 'weekly', termCount: 26, rateBps: 1200 })), sum(terms({ ...base, frequency: 'weekly', termMonths: 6, rateBps: 1200 })));
  assert.equal(sum(terms({ ...base, interestType: 'reducing_balance', frequency: 'monthly', termMonths: 6, rateBps: 100, rateBasis: 'month' })), sum(terms({ ...base, interestType: 'reducing_balance', frequency: 'monthly', termMonths: 6, rateBps: 1200 })));
});
test('daily loans skip the days nobody collects', () => {
  const at = (first: string, n: number, days: number) => dueDates(first, n, 'daily', days); // 3 January 2026 is a Saturday
  assert.deepEqual(at('2026-01-03', 3, 6), ['2026-01-03', '2026-01-05', '2026-01-06']); assert.deepEqual(at('2026-01-03', 2, 5), ['2026-01-05', '2026-01-06']); assert.deepEqual(at('2026-01-03', 2, 7), ['2026-01-03', '2026-01-04']);
  assert.equal(installmentCount(12, 'daily', 6), 312); assert.equal(at('2026-01-05', 1000, 6).length, 1000);
});
