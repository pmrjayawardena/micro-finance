'use client';
import { useI18n } from '@/i18n';
import { Table } from './ui';
export function CentreCollections({ rows }: { rows: any[] }) {
  const { t, f } = useI18n();
  return <Table<any> rows={rows} href={(x) => (x.id ? `/centres/${x.id}` : '/centres')} columns={[{ head: t('f.centre'), cell: (x) => x.name }, { head: t('rep.receipts'), num: true, cell: (x) => x.receipts }, { head: t('rep.on_time'), num: true, cell: (x) => f.pct((x.onTime / x.receipts) * 100, 0) }, { head: t('rep.average_days'), num: true, cell: (x) => <span className={x.averageLate > 7 ? 'late' : ''}>{x.averageLate.toFixed(1)}</span> }, { head: t('collected'), num: true, cell: (x) => f.money(x.amount) }]} />;
}
