'use client';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { LoanList } from '@/components/loan-list';
import { opts } from '@/components/people-forms';
import { AddMember } from '@/components/add-member';
import { useCan } from '@/components/shell';
import { Confirm, Dialog, Facts, Figures, FormError, Head, Loaded, Person, Select, Sheet, Status, Table, Text, useApi, useSubmit, useToast } from '@/components/ui';
import { GroupMeeting, groupBody } from '@/components/group-form';
import { useI18n } from '@/i18n';
import type { Key } from '@/i18n/messages';
import { api, qs } from '@/lib/api';

export default function Group() {
  const { id } = useParams(), { t, f } = useI18n(), can = useCan(), q = useApi(`/groups/${id}`), qc = useQueryClient(), toast = useToast(), [modal, setModal] = useState<'edit' | 'add' | any>(null);
  const done = async () => { await qc.invalidateQueries(); setModal(null); toast(t('saved')); };
  return <Loaded q={q}>{(g) => { const edit = can('groups.write') && g.status !== 'dissolved'; return <><Head face={g.name} title={g.name} sub={<>{g.code} <Status value={g.status} /></>}>{edit && <button className="btn" onClick={() => setModal('edit')}>{t('edit')}</button>}{can('loans.create') && g.status === 'active' && <Link className="btn primary" href={`/loans/new?group=${id}`}>{t('loan.new_group')}</Link>}</Head>
    <Figures items={[{ label: t('members'), value: g.memberList.length }, { label: t('group.issued'), value: g.loansIssued }, { label: t('centre.paid_out'), value: f.money(g.disbursed) }, { label: t('balance'), value: f.money(g.outstanding) }]} />{g.status === 'forming' && <div className="note">{t('group.forming_hint')}</div>}
    <Sheet title={t('details')}><Facts items={[[t('f.centre'), <Link key="c" href={`/centres/${g.centreId}`}>{g.centreName}</Link>], [t('group.leader'), g.memberList.find((m: any) => m.id === g.leaderId)?.name], [t('group.formed'), f.date(g.formedOn)], [t('group.max'), g.maxMembers], [t('centre.meets'), g.meetingDay ? `${t(`day.${g.meetingDay}` as Key)}${g.meetingTime ? `, ${g.meetingTime}` : ''}${g.venue ? `, ${g.venue}` : ''}` : t('group.with_centre')], [t('f.description'), g.description]]} /></Sheet>
    <Sheet flush title={t('members')} actions={edit && g.memberList.length < g.maxMembers && <button className="btn" onClick={() => setModal('add')}>{t('member.add')}</button>}><Table<any> rows={g.memberList} href={(m) => `/clients/${m.id}`} columns={[{ head: t('f.name'), cell: (m) => <Person name={m.name} /> }, { head: t('f.client_no'), cell: (m) => m.code }, { head: t('f.phone'), cell: (m) => m.phone }, { head: t('member.joined'), cell: (m) => f.date(m.joinedOn) }, ...(edit ? [{ head: '', num: true, cell: (m: any) => <button className="btn quiet" onClick={() => setModal(m)}>{t('remove')}</button> }] : [])]} /></Sheet><LoanList loans={g.loans} />
    {modal === 'edit' && <EditGroup group={g} onClose={() => setModal(null)} onDone={done} />}{modal === 'add' && <AddMember path={`/clients${qs({ centreId: g.centreId, ungrouped: true, status: 'active', pageSize: 500 })}`} post={`/groups/${id}/members`} room={g.maxMembers - g.memberList.length} onClose={() => setModal(null)} onDone={done} />}
    {modal?.name && <Confirm title={t('member.remove')} text={t('member.remove_text', { name: modal.name, from: g.name })} action={t('remove')} danger onClose={() => setModal(null)} onRun={async () => { await api(`/groups/${id}/members/${modal.id}`, { method: 'DELETE' }); await done(); }} />}</>; }}</Loaded>;
}
function EditGroup({ group: g, onClose, onDone }: { group: any; onClose: () => void; onDone: () => Promise<void> }) {
  const { t } = useI18n(), s = useSubmit(), [name, setName] = useState(g.name), [leader, setLeader] = useState(String(g.leaderId ?? '')), [max, setMax] = useState(String(g.maxMembers)), [status, setStatus] = useState(g.status), [own, setOwn] = useState({ description: g.description ?? '', meetingDay: g.meetingDay ?? '', meetingTime: g.meetingTime ?? '10:00', venue: g.venue ?? '' });
  return <Dialog title={t('edit_x', { name: g.name })} onClose={onClose}><form style={{ display: 'grid', gap: 16 }} onSubmit={(e) => { e.preventDefault(); s.run(async () => { await api(`/groups/${g.id}`, { method: 'PUT', body: { name, leaderId: Number(leader), maxMembers: Number(max), status, ...groupBody(own) } }); await onDone(); }); }}><Text label={t('f.name')} eg="group" required value={name} onChange={setName} /><Select label={t('group.leader')} value={leader} onChange={setLeader} options={g.memberList.map((m: any) => [m.id, m.name])} /><Text label={t('group.max')} type="number" min={3} max={20} value={max} onChange={setMax} /><Select label={t('f.status')} hint={status === 'dissolved' ? t('group.dissolve_hint') : undefined} value={status} onChange={setStatus} options={opts(t, 'st', [g.memberList.length < 3 ? 'forming' : 'active', 'inactive', 'dissolved'])} /><GroupMeeting value={own} set={setOwn} /><FormError text={s.error} /><footer><button className="btn primary" disabled={s.busy}>{t('save')}</button></footer></form></Dialog>;
}
