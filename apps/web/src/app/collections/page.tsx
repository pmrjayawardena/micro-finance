'use client';
import { useState } from 'react';
import { PaymentForm } from '@/components/loan-parts';
import { CentreCollections } from '@/components/centre-collections';
import { useCentres } from '@/components/people-forms';
import { Figures, Head, ListPage, Loaded, Person, SearchSelect, Select, Sheet, Status, Text, useApi } from '@/components/ui';
import { useI18n } from '@/i18n';
import type { Key } from '@/i18n/messages';
import { qs } from '@/lib/api';
import { today } from '@/lib/format';
export default function Collections() {
  const { t, f } = useI18n(), [loan, setLoan] = useState<any>(null), [day, setDay] = useState(today()), [centreId, setCentre] = useState(''), centres = useCentres(), sum = useApi(`/reports/collections${qs({ from: day, to: day, centreId })}`), detail = useApi(loan ? `/loans/${loan.id}` : null);
  return <><Head title={t('nav.collections')} sub={t('pay.sub')} /><Sheet title={t('pay.action')}><SearchSelect label={t('pay.find')} hint={t('pay.find_hint')} value={loan} onPick={setLoan} path={(q) => `/loans${qs({ q, status: 'active', pageSize: 8 })}`} render={(l) => `${l.borrower}, ${l.number}, ${f.money(l.outstanding)}`} />{loan && <div style={{ marginTop: 18 }}><Loaded q={detail}>{(l) => <PaymentForm key={l.id} loan={l} />}</Loaded></div>}</Sheet>
    <h2>{t('pay.receipts')}</h2>{sum.data && <Figures items={[{ label: t('collected'), value: f.money(sum.data.amount) }, { label: t('rep.receipts'), value: sum.data.receipts }, { label: t('rep.average_receipt'), value: sum.data.receipts ? f.money(Math.round(sum.data.amount / sum.data.receipts)) : '–' }, { label: t('rep.on_time'), value: f.pct(sum.data.receipts ? (sum.data.onTime / sum.data.receipts) * 100 : null) }]} />}{sum.data?.byCentre.length > 0 && <Sheet flush title={t('rep.by_centre')}><CentreCollections rows={sum.data.byCentre} /></Sheet>}<ListPage<any> path="/repayments" params={{ from: day, to: day, centreId }} href={(r) => `/receipts/${r.id}`} empty={t('pay.none')} filters={<><Text label={t('f.date')} type="date" max={today()} value={day} onChange={setDay} /><Select label={t('f.centre')} blank={t('all')} value={centreId} onChange={setCentre} options={centres.map((c: any) => [c.id, c.name])} /></>}
      columns={[{ head: t('f.receipt'), cell: (r) => r.receiptNo }, { head: t('f.borrower'), cell: (r) => <Person name={r.borrower} /> }, { head: t('f.centre'), cell: (r) => r.centreName ?? '–' }, { head: t('f.method'), cell: (r) => t(`method.${r.method}` as Key) }, { head: t('f.received_by'), cell: (r) => r.receivedByName }, { head: t('f.amount'), num: true, cell: (r) => (r.reversedOn ? <Status value="reversed" /> : f.money(r.amount)) }]} /></>;
}
