'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { GroupMeeting, groupBody, type OwnMeeting } from '@/components/group-form';
import { useCentres } from '@/components/people-forms';
import { FormError, Head, Loaded, Select, Sheet, Text, useApi, useSubmit, useToast } from '@/components/ui';
import { useI18n } from '@/i18n';
import { api, qs } from '@/lib/api';

export default function NewGroup() {
  const { t } = useI18n(), router = useRouter(), qc = useQueryClient(), toast = useToast(), s = useSubmit(), centres = useCentres();
  const [name, setName] = useState(''), [centreId, setCentre] = useState(''), [ids, setIds] = useState<number[]>([]), [leader, setLeader] = useState(''), [max, setMax] = useState('5'), [own, setOwn] = useState<OwnMeeting>({ description: '', meetingDay: '', meetingTime: '10:00', venue: '' });
  const people = useApi(centreId ? `/clients${qs({ centreId, ungrouped: true, status: 'active', pageSize: 500 })}` : null), chosen = (people.data?.items ?? []).filter((p: any) => ids.includes(p.id));
  return <><Head title={t('group.add')} sub={t('group.rule')} /><form onSubmit={(e) => { e.preventDefault(); s.run(async () => { const g = await api('/groups', { body: { name, centreId: Number(centreId), memberIds: ids, leaderId: leader ? Number(leader) : null, maxMembers: Number(max), ...groupBody(own) } }); await qc.invalidateQueries(); toast(t('saved')); router.push(`/groups/${g.id}`); }); }}><Sheet>
    <div className="fields"><Text label={t('f.name')} eg="group" error={s.fields.name} required value={name} onChange={setName} /><Select label={t('f.centre')} required blank={t('choose')} value={centreId} onChange={(v) => { setCentre(v); setIds([]); setLeader(''); }} options={centres.filter((c: any) => c.isActive && !c.suspended).map((c: any) => [c.id, c.name])} /><Text label={t('group.max')} type="number" min={3} max={20} required value={max} onChange={setMax} /></div>
    {centreId && <fieldset style={{ border: 0, padding: 0, margin: '20px 0' }}><legend className="strong">{t('group.choose', { n: ids.length })}</legend><Loaded q={people}>{(d) => d.items.length ? <div className="fields" style={{ gap: 0 }}>{d.items.map((p: any) => <label className="check" key={p.id}><input type="checkbox" checked={ids.includes(p.id)} onChange={(e) => setIds(e.target.checked ? [...ids, p.id] : ids.filter((x) => x !== p.id))} />{p.name}</label>)}</div> : <p className="soft">{t('group.no_people')}</p>}</Loaded>{s.fields.memberIds && <p className="late">{s.fields.memberIds}</p>}</fieldset>}
    {chosen.length > 0 && <div className="fields"><Select label={t('group.leader')} blank={t('group.first_member')} value={leader} onChange={setLeader} options={chosen.map((p: any) => [p.id, p.name])} /></div>}
    <div className="fields" style={{ marginTop: 16 }}><GroupMeeting value={own} set={setOwn} /></div>{ids.length > 0 && ids.length < 3 && <div className="note" style={{ marginTop: 16 }}>{t('group.forming_hint')}</div>}
    <FormError text={s.error} /><div className="foot"><button className="btn primary" disabled={s.busy || !ids.length || ids.length > Number(max)}>{t('group.add')}</button><button type="button" className="btn" onClick={() => router.back()}>{t('cancel')}</button></div></Sheet></form></>;
}
