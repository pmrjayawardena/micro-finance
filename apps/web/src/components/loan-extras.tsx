'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { addDays, addMonths, nextDue, today } from '@/lib/format';
import { useCan } from './shell';
import { Area, Check, Confirm, Dialog, Facts, FormError, Money, Sheet, Text, useSubmit, useToast } from './ui';

export function Affordability({ l }: { l: any }) {
  const { t, f } = useI18n();
  if (l.income === null) return null;
  return <Sheet title={t('aff.title')}><Facts items={[[t('aff.income'), f.money(l.income)], [t('aff.expenses'), f.money(l.expenses)], [t('aff.other'), f.money(l.otherPayments)], [t('aff.this'), f.money(l.monthlyPayment)], [t('aff.left'), <span key="l" className={l.monthLeft < 0 ? 'late' : ''}>{l.monthLeft < 0 ? '−' : ''}{f.money(Math.abs(l.monthLeft))}</span>], [t('aff.other_loans'), l.otherLoans.length ? l.otherLoans.map((o: any) => `${o.number} (${f.money(o.outstanding)})`).join(', ') : t('fee.none')]]} />{l.monthLeft < 0 && <div className="note bad" style={{ marginTop: 16 }}>{t('aff.short', { amount: f.money(-l.monthLeft) })}</div>}</Sheet>;
}
export function Guarantors({ l }: { l: any }) {
  const { t } = useI18n(), can = useCan(), qc = useQueryClient(), [add, setAdd] = useState(false), [gone, setGone] = useState<any>(null), open = ['pending', 'approved'].includes(l.status);
  if (!l.guarantors.length && !open) return null;
  return <Sheet title={t('gua.title')} actions={open && can('loans.create') && <button className="btn" onClick={() => setAdd(true)}>{t('gua.add')}</button>}>{l.guarantors.length < l.guarantorsRequired && <div className="note" style={{ marginBottom: 14 }}>{t('gua.need', { n: l.guarantorsRequired, have: l.guarantors.length })}</div>}{l.guarantors.length ? <ul className="docs">{l.guarantors.map((g: any) => <li key={g.id}><span><strong>{g.name}</strong><small>{[g.nic, g.phone, g.relationship, g.address].filter(Boolean).join(', ')}</small>{g.others > 0 && <small className="late">{t('gua.others', { n: g.others })}</small>}</span>{l.status === 'pending' && can('loans.create') && <button className="btn quiet" onClick={() => setGone(g)}>{t('remove')}</button>}</li>)}</ul> : <p className="soft">{t('gua.none')}</p>}
    {add && <AddGuarantor id={l.id} onClose={() => setAdd(false)} />}{gone && <Confirm title={t('gua.title')} text={t('gua.remove_text', { name: gone.name })} danger action={t('remove')} onClose={() => setGone(null)} onRun={async () => { await api(`/loans/${l.id}/guarantors/${gone.id}`, { method: 'DELETE' }); await qc.invalidateQueries(); setGone(null); }} />}</Sheet>;
}
function AddGuarantor({ id, onClose }: { id: number; onClose: () => void }) {
  const { t } = useI18n(), s = useSubmit(), qc = useQueryClient(), [v, set] = useState({ name: '', nic: '', phone: '', address: '', relationship: '' }), up = (k: string) => (x: string) => set((o) => ({ ...o, [k]: x }));
  return <Dialog title={t('gua.add')} onClose={onClose}><form style={{ display: 'grid', gap: 16 }} onSubmit={(e) => { e.preventDefault(); s.run(async () => { await api(`/loans/${id}/guarantors`, { body: v }); await qc.invalidateQueries(); onClose(); }); }}><Text label={t('f.name')} required error={s.fields.name} value={v.name} onChange={up('name')} /><Text label={t('f.nic')} required error={s.fields.nic} value={v.nic} onChange={up('nic')} /><Text label={t('f.phone')} type="tel" required error={s.fields.phone} value={v.phone} onChange={up('phone')} /><Text label={t('f.address')} value={v.address} onChange={up('address')} /><Text label={t('gua.relationship')} value={v.relationship} onChange={up('relationship')} /><FormError text={s.error} /><footer><button className="btn primary" disabled={s.busy}>{t('gua.add')}</button></footer></form></Dialog>;
}
export function Fees({ l }: { l: any }) {
  const { t, f } = useI18n(), can = useCan(), qc = useQueryClient(), s = useSubmit(), [open, setOpen] = useState(false), [amount, setAmount] = useState<number | null>(l.feesDue), [reason, setReason] = useState('');
  if (!l.fees.length) return null;
  return <Sheet title={t('fee.late')} actions={l.feesDue > 0 && can('loans.approve') && <button className="btn" onClick={() => { setAmount(l.feesDue); setOpen(true); }}>{t('fee.waive')}</button>}><ul className="docs">{l.fees.map((x: any) => <li key={x.id}><span><strong>{x.amount < 0 ? t('fee.waived') : x.number ? t('fee.for', { n: x.number }) : t('fee.late')}</strong><small>{f.date(x.chargedOn)}{x.reason ? `, ${x.reason}` : ''}</small></span><b>{x.amount < 0 ? '−' : ''}{f.money(Math.abs(x.amount))}</b></li>)}</ul>
    {open && <Dialog title={t('fee.waive')} onClose={() => setOpen(false)}><form style={{ display: 'grid', gap: 16 }} onSubmit={(e) => { e.preventDefault(); if (!amount) return s.setError(t('err.INVALID_AMOUNT')); s.run(async () => { await api(`/loans/${l.id}/waive-fees`, { body: { amount, reason } }); await qc.invalidateQueries(); setOpen(false); }); }}><Money label={t('f.amount')} required value={amount} onChange={setAmount} /><Area label={t('reason')} required value={reason} onChange={setReason} /><FormError text={s.error} /><footer><button className="btn primary" disabled={s.busy}>{t('fee.waive')}</button></footer></form></Dialog>}</Sheet>;
}
export function Reschedule({ l, onClose }: { l: any; onClose: () => void }) {
  const { t, f } = useI18n(), s = useSubmit(), qc = useQueryClient(), toast = useToast(), left = l.schedule.filter((x: any) => x.principalPaid + x.interestPaid < x.principal + x.interest).length;
  const [n, setN] = useState(String(left)), [first, setFirst] = useState(nextDue(today(), l.frequency, l.dailyDays)), [reason, setReason] = useState(''), [agreed, setAgreed] = useState(false);
  return <Dialog title={t('res.action')} onClose={onClose}><form style={{ display: 'grid', gap: 16 }} onSubmit={(e) => { e.preventDefault(); s.run(async () => { await api(`/loans/${l.id}/reschedule`, { body: { installments: Number(n), firstDueOn: first, reason, agreed } }); await qc.invalidateQueries(); toast(t('saved')); onClose(); }); }}><p>{t('res.text', { amount: f.money(l.outstanding) })}</p><Text label={t('res.count')} type="number" min={1} max={1000} required value={n} onChange={setN} hint={Number(n) > 0 ? t('res.each', { amount: f.money(Math.ceil(l.outstanding / Number(n) / 100) * 100) }) : undefined} /><Text label={t('loan.first')} type="date" required min={addDays(today(), 1)} max={addMonths(today(), 12)} value={first} onChange={setFirst} /><Area label={t('reason')} required value={reason} onChange={setReason} /><Check label={t('res.agreed')} checked={agreed} onChange={setAgreed} /><FormError text={s.error} /><footer><button className="btn primary" disabled={s.busy || !agreed}>{t('res.action')}</button></footer></form></Dialog>;
}
