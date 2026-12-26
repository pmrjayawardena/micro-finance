'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { PreviewFacts, ScheduleTable } from '@/components/loan-parts';
import { opts } from '@/components/people-forms';
import { BASES, TermFields, type Terms, termsBody, termsOf, termsOk } from '@/components/terms';
import { Head, Money, Select, Sheet, Text, useApi } from '@/components/ui';
import { useI18n } from '@/i18n';
import { api, qs } from '@/lib/api';
import { nextDue, today } from '@/lib/format';

export default function CalculatorPage() {
  const { t } = useI18n(), can = useCan(), products = useApi<any[]>('/loan-products').data ?? [], [product, setProduct] = useState(''), [principal, setP] = useState<number | null>(50_000_00), [rate, setRate] = useState('18'), [terms, setTerms] = useState<Terms>({ term: '12', unit: 'months', freq: 'monthly', days: '6' }), [basis, setBasis] = useState('year'), [type, setType] = useState('flat'), [fee, setFee] = useState('2');
  const p = products.find((x) => x.id === Number(product)), tier = p && principal ? (p.tiers.find((x: any) => principal >= x.minAmount && principal <= x.maxAmount)?.rateBps ?? p.rateBps) : null;
  const pick = (id: string) => { setProduct(id); const x = products.find((y) => y.id === Number(id)); if (x) { setTerms(termsOf(x)); setBasis(x.rateBasis); setType(x.interestType); setFee(String(x.processingFeeBps / 100)); setRate(String(x.rateBps / 100)); } };
  const bps = tier ?? Math.round(Number(rate) * 100), ok = principal && bps >= 0 && bps <= 20000 && termsOk(terms);
  const base = { principal, ...termsBody(terms), rateBasis: basis, processingFeeBps: Math.round(Number(fee) * 100) || 0, insuranceFeeBps: p?.insuranceFeeBps ?? 0, rateBps: bps, firstRepaymentOn: nextDue(today(), terms.freq, Number(terms.days)) };
  const q = useQuery({ queryKey: ['calc', base], enabled: !!ok, placeholderData: (o: any) => o, queryFn: async () => { const [flat, reducing_balance] = await Promise.all((basis === 'loan' ? ['flat'] : ['flat', 'reducing_balance']).map((interestType) => api('/loans/preview', { body: { ...base, interestType } }))); return { flat, reducing_balance } as any; } });
  return <><Head title={t('nav.calculator')} sub={t('calc.sub')} /><Sheet><div className="fields"><Select label={t('f.product')} blank={t('calc.own')} value={product} onChange={pick} options={products.filter((x) => x.isActive).map((x) => [x.id, x.name])} /><Money label={t('f.amount')} value={principal} onChange={setP} /><Text label={t('f.rate')} type="number" step="0.01" min={0} max={200} disabled={Boolean(p)} value={tier !== null ? String(tier / 100) : rate} onChange={setRate} /><Select label={t('f.rate_basis')} disabled={Boolean(p)} value={basis} onChange={(x) => { setBasis(x); if (x === 'loan') setType('flat'); }} options={opts(t, 'basis', BASES)} /><TermFields value={terms} set={setTerms} /><Select label={t('f.interest_type')} value={type} onChange={setType} options={opts(t, 'interest', basis === 'loan' ? ['flat'] : ['flat', 'reducing_balance'])} /><Text label={t('f.processing_fee')} type="number" step="0.01" min={0} max={50} value={fee} onChange={setFee} /></div></Sheet>
    {q.data && ok && <><div className="cols">{(['flat', 'reducing_balance'] as const).filter((k) => q.data[k]).map((k) => <Sheet key={k} title={<>{t(`interest.${k}`)}{type === k ? <> <span className="badge good">{t('chosen')}</span></> : null}</>}><PreviewFacts p={q.data[k]} /></Sheet>)}</div><Sheet flush title={t('schedule')} actions={p && can('loans.create') && <Link className="btn primary" href={`/loans/new${qs({ product, amount: principal, ...terms })}`}>{t('calc.apply')}</Link>}><ScheduleTable rows={(q.data[type] ?? q.data.flat).schedule} /></Sheet></>}</>;
}
