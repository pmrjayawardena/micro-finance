'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { addDays, type Format, today } from '@/lib/format';
import { opts } from './people-forms';
import { useCan } from './shell';
import { Facts, FormError, Money, Select, Table, Text, useSubmit, useToast } from './ui';

export const lateFeeText = (f: Format, l: { lateFeeFixed: number; lateFeeBps: number }) => [l.lateFeeFixed && f.money(l.lateFeeFixed), l.lateFeeBps && f.rate(l.lateFeeBps)].filter(Boolean).join(' + ');
export const METHODS = ['cash', 'bank_transfer', 'cheque', 'mobile_money', 'digital_wallet'];
export type Row = { id?: number; number: number; dueOn: string; principal: number; interest: number; principalPaid?: number; interestPaid?: number };

/** One stamped box per installment, like the borrower's passbook. */
export function Passbook({ rows }: { rows: Row[] }) {
  const { t, f } = useI18n(), now = today(), paid = (r: Row) => (r.principalPaid ?? 0) + (r.interestPaid ?? 0), next = rows.find((r) => paid(r) < r.principal + r.interest && r.dueOn >= now)?.number;
  return <><div className="passbook">{rows.map((r) => { const total = r.principal + r.interest, p = paid(r), full = p >= total, late = !full && r.dueOn < now; return <span key={r.number} className={[full ? 'paid' : '', p > 0 && !full ? 'part' : '', late ? 'late' : '', r.number === next ? 'next' : ''].join(' ')} style={{ '--fill': `${(p / total) * 100}%` } as React.CSSProperties} title={`${r.number}: ${f.date(r.dueOn)}, ${f.money(total)}${p && !full ? ` (${f.money(p)})` : ''}`}>{r.number}</span>; })}</div>
    <div className="legend"><span><i style={{ background: 'var(--leaf)' }} />{t('paid')}</span><span><i style={{ background: 'var(--chilli-wash)', border: '1px solid var(--chilli)' }} />{t('overdue')}</span><span><i style={{ border: '2px solid var(--turmeric)' }} />{t('next_due')}</span><span><i style={{ border: '1px solid var(--rule-strong)' }} />{t('to_come')}</span></div></>;
}
export function ScheduleTable({ rows, showPaid }: { rows: Row[]; showPaid?: boolean }) {
  const { t, f } = useI18n(), now = today(), sum = (g: (r: Row) => number) => rows.reduce((s, r) => s + g(r), 0), total = (r: Row) => r.principal + r.interest, paid = (r: Row) => (r.principalPaid ?? 0) + (r.interestPaid ?? 0);
  let left = sum((r) => r.principal);
  return <Table<any> rows={rows.map((r) => ({ ...r, id: r.number, left: (left -= r.principal) }))} columns={[{ head: '#', cell: (r) => r.number }, { head: t('due_date'), cell: (r) => <span className={showPaid && r.dueOn < now && paid(r) < total(r) ? 'late' : ''}>{f.date(r.dueOn)}</span> }, { head: t('principal'), num: true, cell: (r) => f.exact(r.principal) }, { head: t('interest'), num: true, cell: (r) => f.exact(r.interest) }, { head: t('installment'), num: true, cell: (r) => f.exact(total(r)) }, { head: t('loan.left_after'), num: true, cell: (r) => f.exact(r.left) }, ...(showPaid ? [{ head: t('paid'), num: true, cell: (r: Row) => (paid(r) ? f.exact(paid(r)) : '–') }] : [])]}
    foot={<tr><td colSpan={2}>{t('total')}</td><td className="num">{f.exact(sum((r) => r.principal))}</td><td className="num">{f.exact(sum((r) => r.interest))}</td><td className="num">{f.exact(sum(total))}</td><td />{showPaid && <td className="num">{f.exact(sum(paid))}</td>}</tr>} />;
}
export function PreviewFacts({ p }: { p: any }) {
  const { t, f } = useI18n();
  return <>{p.aboveCap && <div className="note bad" style={{ marginBottom: 14 }}>{t('loan.above_cap')}</div>}<Facts items={[[t('installment'), f.money(p.installment)], [t('loan.effective'), p.effectiveRateBps !== null && f.pct(p.effectiveRateBps / 100)], [t('loan.count'), p.schedule.length], [t('loan.total_interest'), f.money(p.totalInterest)], [t('loan.total_payable'), f.money(p.totalPayable)], [t('loan.processing_fee'), f.money(p.processingFee)], [t('loan.insurance_fee'), f.money(p.insuranceFee)], [t('loan.net'), f.money(p.netDisbursed)]]} /></>;
}
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
export function PaymentForm({ loan, onDone }: { loan: any; onDone?: () => void }) {
  const { t, f } = useI18n(), s = useSubmit(), router = useRouter(), qc = useQueryClient(), toast = useToast(), key = useRef(newKey()), limit = addDays(today(), -7), earliest = !useCan()('repayments.reverse') && loan.disbursedOn < limit ? limit : loan.disbursedOn;
  const [amount, setAmount] = useState<number | null>(loan.dueNow || null), [paidOn, setDay] = useState(today()), [method, setMethod] = useState('cash'), [reference, setRef] = useState(''), [notes, setNotes] = useState('');
  return <form onSubmit={(e) => { e.preventDefault(); if (!amount) return s.setError(t('err.INVALID_AMOUNT')); s.run(async () => { const r = await api('/repayments', { body: { loanId: loan.id, amount, paidOn, method, reference, notes, idempotencyKey: key.current } }); await qc.invalidateQueries(); toast(t(r.closed ? 'pay.done_closed' : 'pay.done', { receipt: r.receiptNo })); onDone?.(); router.push(`/receipts/${r.id}`); }); }}>
    <Facts items={[[t('f.borrower'), loan.borrower], [t('pay.due_now'), f.money(loan.dueNow)], [t('balance'), f.money(loan.outstanding)], ...(loan.feesDue ? [[t('fee.due'), f.money(loan.feesDue)] as [string, string]] : [])]} />
    <div className="fields" style={{ marginTop: 18 }}><Money label={t('pay.amount')} error={s.fields.amount} hint={<span className="actions"><button type="button" className="btn quiet" onClick={() => setAmount(loan.dueNow)}>{t('pay.use_due')}</button><button type="button" className="btn quiet" onClick={() => setAmount(loan.outstanding + (loan.feesDue ?? 0))}>{t('pay.use_all')}</button></span>} value={amount} onChange={setAmount} required /><Text label={t('pay.date')} type="date" min={earliest} max={today()} required value={paidOn} onChange={setDay} /><Select label={t('f.method')} value={method} onChange={setMethod} options={opts(t, 'method', METHODS)} />{method !== 'cash' && <Text label={t('f.reference')} value={reference} onChange={setRef} />}<Text label={t('f.notes')} value={notes} onChange={setNotes} /></div>
    <FormError text={s.error} /><div className="foot"><button className="btn primary" disabled={s.busy}>{t('pay.action')}</button></div></form>;
}
