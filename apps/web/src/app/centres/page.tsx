'use client';
import Link from 'next/link';
import { centreStatus } from '@/components/people-forms';
import { useCan } from '@/components/shell';
import { Head, ListPage, Status } from '@/components/ui';
import { useI18n } from '@/i18n';
import type { Key } from '@/i18n/messages';
export default function Centres() {
  const { t, f } = useI18n(), add = useCan()('centres.write') && <Link className="btn primary" href="/centres/new">{t('centre.add')}</Link>;
  return <><Head title={t('nav.centres')}>{add}</Head><ListPage<any> path="/centres" summary={(d) => [{ label: t('nav.centres'), value: d.total }, { label: t('st.active'), value: d.summary.active }, { label: t('outstanding_principal'), value: f.short(d.summary.outstanding) }, { label: t('collected_30'), value: f.short(d.summary.collected) }]} href={(c) => `/centres/${c.id}`} empty={<>{t('centre.empty')}<br />{add}</>} columns={[{ head: t('f.name'), cell: (c) => c.name }, { head: t('f.code'), cell: (c) => c.code }, { head: t('f.branch'), cell: (c) => c.branchName }, { head: t('f.officer'), cell: (c) => c.officerName ?? '–' }, { head: t('centre.meets'), cell: (c) => `${t(`day.${c.meetingDay}` as Key)}, ${c.meetingTime}` }, { head: t('members'), num: true, cell: (c) => c.members }, { head: t('outstanding_principal'), num: true, cell: (c) => (c.outstanding ? f.money(c.outstanding) : '–') }, { head: t('collected_30'), num: true, cell: (c) => (c.collected ? f.money(c.collected) : '–') }, { head: t('f.status'), cell: (c) => <Status value={centreStatus(c)} /> }]} /></>;
}
