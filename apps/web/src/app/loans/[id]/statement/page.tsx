'use client';
import { Printer } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { LANG_NAMES } from '@/components/shell';
import { Head, Loaded, Select, useApi } from '@/components/ui';
import { translate, useI18n } from '@/i18n';
import type { Key, Lang } from '@/i18n/messages';
import { makeFormat, today } from '@/lib/format';
/** Every amount added and every payment, with the balance after each. */
export default function Statement() {
  const { id } = useParams(), ui = useI18n(), [choice, setChoice] = useState<Lang | ''>('');
  return <Loaded q={useApi(`/loans/${id}`)}>{(l) => {
    const lang: Lang = choice || l.clientLanguage || ui.lang, t = (k: Key, v?: Record<string, string | number>) => translate(lang, k, v), f = makeFormat(lang), start = l.disbursedOn ?? l.appliedOn;
    let balance = 0;
    const lines = [{ on: start, what: t('ag.lent'), add: l.principal, paid: 0 }, { on: start, what: t('stm.interest'), add: l.totalInterest, paid: 0 },
      ...[...l.fees.map((x: any) => ({ on: x.chargedOn, what: x.amount < 0 ? `${t('fee.late')}: ${t('fee.waived')}` : t('fee.late'), add: x.amount, paid: 0 })), ...l.repayments.filter((r: any) => !r.reversedOn).reverse().map((r: any) => ({ on: r.paidOn, what: `${t('paid')}, ${r.receiptNo}`, add: 0, paid: r.amount }))].sort((a, b) => a.on.localeCompare(b.on))].map((x) => ({ ...x, balance: (balance += x.add - x.paid) }));
    return <><Head title={ui.t('stm.title', { number: l.number })}><Link className="btn" href={`/loans/${id}`}>{ui.t('back')}</Link><button className="btn primary" onClick={() => window.print()}><Printer size={17} aria-hidden />{ui.t('print')}</button></Head><div className="filters no-print"><Select label={ui.t('ag.language')} value={lang} onChange={(v) => setChoice(v as Lang)} options={Object.entries(LANG_NAMES)} /></div>
      <article className="paper" lang={lang}><header><div><h2>{l.lender.name}</h2><p>{[l.branchName, l.lender.address ?? l.branchAddress, l.lender.phone ?? l.branchPhone].filter(Boolean).join(', ')}</p></div><div><strong>{t('stm.title', { number: l.number })}</strong><p>{t('stm.on', { date: f.date(today()) })}</p></div></header>
        <p>{l.borrower}{l.clientNic ? `, ${l.clientNic}` : ''}. {t(`st.${l.status}` as Key)}.</p><table className="grid"><thead><tr><th>{t('f.date')}</th><th>{t('stm.what')}</th><th>{t('stm.owed')}</th><th>{t('paid')}</th><th>{t('balance')}</th></tr></thead><tbody>{lines.map((x, i) => <tr key={i}><td>{f.date(x.on)}</td><td>{x.what}</td><td>{x.add ? f.exact(x.add) : ''}</td><td>{x.paid ? f.exact(x.paid) : ''}</td><td>{f.exact(x.balance)}</td></tr>)}</tbody><tfoot><tr><td colSpan={4}>{t('balance')}</td><td>{f.exact(balance)}</td></tr></tfoot></table>
        {l.status === 'active' && <p>{t('overdue')}: {f.money(l.overdue)}. {t('next_due')}: {l.nextDueOn ? f.date(l.nextDueOn) : '–'}.</p>}</article></>;
  }}</Loaded>;
}
