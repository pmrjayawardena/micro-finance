'use client';
import Link from 'next/link';
import { useState } from 'react';
import { opts, useCentres } from '@/components/people-forms';
import { useCan } from '@/components/shell';
import { Head, ListPage, Overdue, Person, Select, Status } from '@/components/ui';
import { useI18n } from '@/i18n';
export default function Loans() {
  const { t, f } = useI18n(), centres = useCentres(), [status, setStatus] = useState(''), [centreId, setCentre] = useState(''), add = useCan()('loans.create') && <Link className="btn primary" href="/loans/new">{t('loan.new')}</Link>;
  return <><Head title={t('nav.loans')}>{add}</Head><ListPage<any> path="/loans" params={{ status, centreId }} href={(l) => `/loans/${l.id}`} summary={(d) => [{ label: t('rep.active_loans'), value: d.summary.active }, { label: t('loan.lent'), value: f.short(d.summary.principal) }, { label: t('balance'), value: f.short(d.summary.outstanding) }, { label: t('rep.overdue_loans'), value: d.summary.late, bad: d.summary.late > 0 }]} empty={<>{t('loan.empty')}<br />{add}</>}
    filters={<><Select label={t('f.status')} blank={t('all')} value={status} onChange={setStatus} options={opts(t, 'st', ['pending', 'approved', 'active', 'closed', 'rejected', 'cancelled', 'written_off'])} /><Select label={t('f.centre')} blank={t('all')} value={centreId} onChange={setCentre} options={centres.map((c: any) => [c.id, c.name])} /></>}
    columns={[{ head: t('f.loan_no'), cell: (l) => l.number }, { head: t('f.borrower'), cell: (l) => <Person name={l.borrower} /> }, { head: t('f.centre'), cell: (l) => l.centreName ?? '–' }, { head: t('f.product'), cell: (l) => l.productName }, { head: t('f.amount'), num: true, cell: (l) => f.money(l.principal) }, { head: t('balance'), num: true, cell: (l) => (l.outstanding ? f.money(l.outstanding) : '–') }, { head: t('next_due'), cell: (l) => (l.nextDueOn ? f.dayMonth(l.nextDueOn) : '–') }, { head: t('f.status'), cell: (l) => <span className="actions"><Status value={l.status} /><Overdue days={l.daysOverdue} /></span> }]} /></>;
}
