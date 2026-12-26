'use client';
import Link from 'next/link';
import { useState } from 'react';
import { opts, useCentres } from '@/components/people-forms';
import { useCan } from '@/components/shell';
import { Head, ListPage, Person, Select, Status } from '@/components/ui';
import { useI18n } from '@/i18n';

export default function Clients() {
  const { t, f } = useI18n(), can = useCan(), centres = useCentres(), [centreId, setCentre] = useState(''), [status, setStatus] = useState('');
  const add = can('clients.write') && <Link className="btn primary" href="/clients/new">{t('client.add')}</Link>;
  return <><Head title={t('nav.clients')}>{add}</Head>
    <ListPage<any> path="/clients" params={{ centreId, status }} href={(c) => `/clients/${c.id}`} empty={<>{t('client.empty')}<br />{add}</>}
      filters={<><Select label={t('f.centre')} blank={t('all')} value={centreId} onChange={setCentre} options={centres.map((c: any) => [c.id, c.name])} /><Select label={t('f.status')} blank={t('all')} value={status} onChange={setStatus} options={opts(t, 'st', ['active', 'inactive', 'blacklisted'])} /></>}
      columns={[{ head: t('f.name'), cell: (c) => <Person name={c.name} /> }, { head: t('f.client_no'), cell: (c) => c.code }, { head: t('f.nic'), cell: (c) => c.nic }, { head: t('f.phone'), cell: (c) => c.phone }, { head: t('f.centre'), cell: (c) => c.centreName ?? '–' }, { head: t('balance'), num: true, cell: (c) => (c.outstanding ? f.money(c.outstanding) : '–') }, { head: t('f.status'), cell: (c) => <Status value={c.status} /> }]} /></>;
}
