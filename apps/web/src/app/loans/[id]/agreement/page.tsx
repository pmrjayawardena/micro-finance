'use client';
import { Printer } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { LANG_NAMES } from '@/components/shell';
import { Head, Loaded, Select, useApi } from '@/components/ui';
import { translate, useI18n } from '@/i18n';
import type { Key, Lang } from '@/i18n/messages';
import { makeFormat } from '@/lib/format';
/** The agreement the borrower signs, in their own language. Every figure comes from the loan, so nothing is left blank to fill in later. */
export default function Agreement() {
  const { id } = useParams(), ui = useI18n(), [choice, setChoice] = useState<Lang | ''>('');
  return <Loaded q={useApi(`/loans/${id}`)}>{(l) => {
    const lang: Lang = choice || l.clientLanguage || ui.lang, t = (k: Key, v?: Record<string, string | number>) => translate(lang, k, v), f = makeFormat(lang), c = l.lender, plan = l.signedSchedule, sum = (k: string) => plan.reduce((s: number, x: any) => s + x[k], 0);
    const fixed = l.lateFeeFixed ? f.money(l.lateFeeFixed) : '', percent = l.lateFeeBps ? f.rate(l.lateFeeBps) : '', fee = fixed && percent ? t('ag.fee_mix', { fixed, percent }) : fixed || t('ag.fee_only', { percent });
    const sign = (role: string, name: string, extra?: string) => <div className="sign-box" key={role + name}><i /><strong>{name}</strong><span>{role}{extra ? `, ${extra}` : ''}</span><small>{t('ag.sign_date')}</small></div>;
    return <><Head title={ui.t('ag.title')} sub={l.number}><Link className="btn" href={`/loans/${id}`}>{ui.t('back')}</Link><button className="btn primary" onClick={() => window.print()}><Printer size={17} aria-hidden />{ui.t('print')}</button></Head>
      <div className="note no-print">{ui.t('ag.review')}</div><div className="filters no-print"><Select label={ui.t('ag.language')} value={lang} onChange={(v) => setChoice(v as Lang)} options={Object.entries(LANG_NAMES)} /></div>
      <article className="paper" lang={lang}><header><div><h2>{c.name}</h2><p>{[l.branchName, c.address ?? l.branchAddress, c.phone ?? l.branchPhone].filter(Boolean).join(', ')}</p><p>{[c.registrationNo && `${t('co.registration')}: ${c.registrationNo}`, c.licenceNo && `${t('co.licence')}: ${c.licenceNo}`].filter(Boolean).join(', ')}</p></div><div><strong>{t('ag.title')}</strong><p>{l.number}</p></div></header>
        <p>{t('ag.between', { company: c.name, name: l.borrower })}</p>{l.clientNic && <p>{t('f.nic')}: {l.clientNic}{l.clientAddress ? `. ${t('f.address')}: ${l.clientAddress}` : ''}</p>}
        <table className="terms"><tbody>{([['ag.lent', f.money(l.principal)], ['ag.nominal', `${t(`rate.${l.rateBasis}` as Key, { rate: f.rate(l.rateBps) })}, ${t(`interest.${l.interestType}` as Key)}`], ['loan.effective', l.effectiveRateBps === null ? '–' : f.pct(l.effectiveRateBps / 100)], ['loan.total_interest', f.money(l.totalInterest)], ['loan.processing_fee', f.money(l.processingFee)], ['loan.insurance_fee', f.money(l.insuranceFee)], ['ag.receive', f.money(l.netDisbursed)], ['loan.total_payable', f.money(l.principal + l.totalInterest)], ['ag.count', `${plan.length}, ${t(`freq.${l.frequency}` as Key)}${l.frequency === 'daily' ? `, ${t(`days.${l.dailyDays}` as Key)}` : ''}`], ['ag.first', `${f.money(plan[0].principal + plan[0].interest)}, ${f.date(plan[0].dueOn)}`], ...(l.purpose ? [['f.purpose', l.purpose]] : []), ...(l.collateral ? [['f.collateral', l.collateral]] : [])] as [Key, string][]).map(([k, v]) => <tr key={k}><th>{t(k)}</th><td>{v}</td></tr>)}</tbody></table>
        <h3>{t('ag.terms')}</h3><ol><li>{t('ag.t_pay')}</li><li>{l.lateFeeFixed || l.lateFeeBps ? t('ag.t_late', { days: l.graceDays, fee }) : t('ag.t_nolate')}</li><li>{t('ag.t_cap')}</li><li>{t('ag.t_early')}</li><li>{t('ag.t_change')}</li><li>{t('ag.t_rights')}</li><li>{t('ag.t_data')}</li></ol>
        <h3>{t('schedule')}</h3><table className="grid"><thead><tr><th>#</th><th>{t('due_date')}</th><th>{t('principal')}</th><th>{t('interest')}</th><th>{t('installment')}</th></tr></thead><tbody>{plan.map((s: any) => <tr key={s.number}><td>{s.number}</td><td>{f.date(s.dueOn)}</td><td>{f.exact(s.principal)}</td><td>{f.exact(s.interest)}</td><td>{f.exact(s.principal + s.interest)}</td></tr>)}</tbody><tfoot><tr><td colSpan={2}>{t('total')}</td><td>{f.exact(sum('principal'))}</td><td>{f.exact(sum('interest'))}</td><td>{f.exact(sum('principal') + sum('interest'))}</td></tr></tfoot></table>
        <section className="keep"><p>{t('ag.confirm')}</p><div className="signs">{l.allocations.length ? l.allocations.map((a: any) => sign(t('ag.borrower'), a.name, f.money(a.amount))) : sign(t('ag.borrower'), l.borrower, l.clientNic)}{l.guarantors.map((g: any) => sign(t('ag.guarantor'), g.name, g.nic))}{sign(t('ag.lender'), c.name)}{sign(t('ag.witness'), '\u00a0')}</div></section></article></>;
  }}</Loaded>;
}
