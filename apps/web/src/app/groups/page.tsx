'use client';
import Link from 'next/link';
import { useCan } from '@/components/shell';
import { Head, ListPage, Status } from '@/components/ui';
import { useI18n } from '@/i18n';
export default function Groups() {
  const { t, f } = useI18n(), add = useCan()('groups.write') && <Link className="btn primary" href="/groups/new">{t('group.add')}</Link>;
  return <><Head title={t('nav.groups')} sub={t('group.sub')}>{add}</Head><ListPage<any> path="/groups" summary={(d) => [{ label: t('nav.groups'), value: d.total }, { label: t('st.active'), value: d.summary.active }, { label: t('st.forming'), value: d.summary.forming }, { label: t('members'), value: d.summary.members }]} href={(g) => `/groups/${g.id}`} empty={<>{t('group.empty')}<br />{add}</>} columns={[{ head: t('f.name'), cell: (g) => g.name }, { head: t('f.code'), cell: (g) => g.code }, { head: t('f.centre'), cell: (g) => g.centreName }, { head: t('group.leader'), cell: (g) => g.leaderName ?? '–' }, { head: t('members'), num: true, cell: (g) => `${g.members} / ${g.maxMembers}` }, { head: t('balance'), num: true, cell: (g) => (g.outstanding ? f.money(g.outstanding) : '–') }, { head: t('f.status'), cell: (g) => <Status value={g.status} /> }]} /></>;
}
