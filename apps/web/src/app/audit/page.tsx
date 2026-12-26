'use client';
import { useState } from 'react';
import { opts } from '@/components/people-forms';
import { Head, Loaded, Pager, Select, Sheet, Table, useApi } from '@/components/ui';
import { useI18n } from '@/i18n';
import type { Key } from '@/i18n/messages';
import { type Page, qs } from '@/lib/api';
const ENTITIES = ['loan', 'repayment', 'client', 'group', 'centre', 'meeting', 'product', 'user', 'branch', 'journal', 'import', 'document', 'complaint', 'message', 'company'];
export default function Audit() {
  const { t, f, has } = useI18n(), [page, setPage] = useState(1), [entity, setEntity] = useState(''), name = (p: string, v: string) => (has(`${p}.${v}`) ? t(`${p}.${v}` as Key) : v);
  return <><Head title={t('nav.audit')} sub={t('audit.sub')} /><div className="filters"><Select label={t('audit.what')} blank={t('all')} value={entity} onChange={(v) => { setEntity(v); setPage(1); }} options={opts(t, 'ent', ENTITIES)} /></div><Sheet flush><Loaded q={useApi<Page>(`/audit${qs({ page, entity, pageSize: 50 })}`)}>{(d) => <><Table<any> rows={d.items} columns={[{ head: t('audit.when'), cell: (a) => <span className="nowrap">{f.dateTime(a.at)}</span> }, { head: t('audit.who'), cell: (a) => a.user ?? '–' }, { head: t('audit.action'), cell: (a) => name('act', a.action) }, { head: t('audit.what'), cell: (a) => `${name('ent', a.entity)} ${a.data?.number ?? a.data?.receipt ?? a.data?.code ?? a.entityId ?? ''}` }, { head: t('details'), cell: (a) => <span className="small soft" style={{ overflowWrap: 'anywhere' }}>{[a.data?.amount && f.money(a.data.amount), a.data?.reason ?? a.data?.note, a.data?.ip].filter(Boolean).join(', ')}</span> }]} /><Pager page={d} set={setPage} /></>}</Loaded></Sheet></>;
}
