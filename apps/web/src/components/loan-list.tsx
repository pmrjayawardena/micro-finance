'use client';
import { useI18n } from '@/i18n';
import { Sheet, Status, Table } from './ui';
export function LoanList({ loans }: { loans: any[] }) {
  const { t, f } = useI18n();
  return <Sheet flush title={t('nav.loans')}><Table rows={loans} href={(l) => `/loans/${l.id}`} empty={t('loan.none')} columns={[{ head: t('f.loan_no'), cell: (l) => l.number }, { head: t('f.date'), cell: (l) => f.date(l.disbursedOn ?? l.appliedOn) }, { head: t('f.amount'), num: true, cell: (l) => f.money(l.principal) }, { head: t('balance'), num: true, cell: (l) => (l.outstanding ? f.money(l.outstanding) : '–') }, { head: t('f.status'), cell: (l) => <Status value={l.status} /> }]} /></Sheet>;
}
