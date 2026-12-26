'use client';
import { Printer } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { Head, Loaded, Select, useApi } from '@/components/ui';
import { LANG_NAMES } from '@/components/shell';
import { translate, useI18n } from '@/i18n';
import type { Key, Lang } from '@/i18n/messages';
import { makeFormat } from '@/lib/format';
/** Printed in the borrower's own language, whatever language the officer works in. */
export default function Receipt() {
  const { id } = useParams(), ui = useI18n(), [choice, setChoice] = useState<Lang | ''>('');
  return <Loaded q={useApi(`/repayments/${id}`)}>{(r) => { const lang: Lang = choice || r.language || ui.lang, t = (k: Key) => translate(lang, k), f = makeFormat(lang); return <><Head title={ui.t('receipt.title', { number: r.receiptNo })}><Link className="btn" href={`/loans/${r.loanId ?? ''}`} hidden={!r.loanId}>{ui.t('back')}</Link><button className="btn primary" onClick={() => window.print()}><Printer size={17} aria-hidden />{ui.t('print')}</button></Head>
    <div className="filters no-print"><Select label={ui.t('receipt.language')} value={lang} onChange={(v) => setChoice(v as Lang)} options={Object.entries(LANG_NAMES)} /></div>
    <article className="receipt" lang={lang}><h2>{r.companyName}</h2><p className="small">{r.branchName}{r.branchAddress ? `, ${r.branchAddress}` : ''}{r.branchPhone ? `, ${r.branchPhone}` : ''}</p>{r.reversedOn && <p className="note bad">{t('receipt.void')}</p>}<dl><dt>{t('f.receipt')}</dt><dd>{r.receiptNo}</dd><dt>{t('f.date')}</dt><dd>{f.date(r.paidOn)}</dd><dt>{t('f.borrower')}</dt><dd>{r.borrower}</dd><dt>{t('f.loan_no')}</dt><dd>{r.loanNumber}</dd><dt>{t('f.method')}</dt><dd>{t(`method.${r.method}` as Key)}</dd>{r.reference && <><dt>{t('f.reference')}</dt><dd>{r.reference}</dd></>}</dl><div className="total"><span>{t('receipt.received')}</span><span>{f.money(r.amount)}</span></div><dl><dt>{t('principal')}</dt><dd>{f.money(r.principal)}</dd><dt>{t('interest')}</dt><dd>{f.money(r.interest)}</dd>{r.fees > 0 && <><dt>{t('fee.late')}</dt><dd>{f.money(r.fees)}</dd></>}<dt>{t('receipt.balance')}</dt><dd>{f.money(r.outstanding)}</dd><dt>{t('f.received_by')}</dt><dd>{r.receivedByName}</dd></dl><p className="small">{t('receipt.thanks')}</p></article></>; }}</Loaded>;
}
