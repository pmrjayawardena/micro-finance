'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { opts } from '@/components/people-forms';
import { Head, Loaded, Pager, Person, Select, Sheet, Status, Table, useApi, useToast } from '@/components/ui';
import { useI18n } from '@/i18n';
import { api, type Page, qs } from '@/lib/api';
const TONE: Record<string, string> = { sent: 'good', failed: 'bad', queued: 'wait', sending: 'wait' };
export default function Messages() {
  const { t, f, errorText } = useI18n(), qc = useQueryClient(), toast = useToast(), company = useApi('/company'), [status, setStatus] = useState(''), [page, setPage] = useState(1);
  const again = async (id: number) => { try { await api(`/messages/${id}/retry`, { method: 'POST' }); await qc.invalidateQueries(); } catch (e) { toast(errorText(e)); } };
  return <><Head title={t('nav.messages')} sub={t('msg.sub')} />{company.data && !company.data.messagesOn && <div className="note">{t('co.sms_off')}</div>}<div className="filters"><Select label={t('f.status')} blank={t('all')} value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={opts(t, 'st', ['sent', 'queued', 'failed'])} /></div>
    <Sheet flush><Loaded q={useApi<Page>(`/messages${qs({ status, page })}`)}>{(d) => <><Table<any> rows={d.items} empty={t('msg.none')} columns={[{ head: t('f.client'), cell: (m) => <><Person name={m.name} /><span className="soft small">{m.phone}</span></> }, { head: t('msg.text'), cell: (m) => <span className="long">{m.body}</span> }, { head: t('f.date'), cell: (m) => <span className="nowrap">{f.dateTime(m.sentAt ?? m.createdAt)}</span> }, { head: t('f.status'), cell: (m) => <><Status value={m.status} tone={TONE[m.status]} />{m.error && <><br /><span className="soft small">{m.error}</span></>}</> }, { head: '', num: true, cell: (m) => m.status === 'failed' && <button className="btn" onClick={() => again(m.id)}>{t('msg.retry')}</button> }]} /><Pager page={d} set={setPage} /></>}</Loaded></Sheet></>;
}
