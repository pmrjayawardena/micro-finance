'use client';
import { useQueryClient } from '@tanstack/react-query';
import { LocateFixed } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useI18n } from '@/i18n';
import type { Key } from '@/i18n/messages';
import { api, qs } from '@/lib/api';
import { addDays, readNic, today } from '@/lib/format';
import { LANG_NAMES, useMe } from './shell';
import { Check, FormError, Money, Select, Sheet, Suggest, Text, useApi, useSubmit, useToast } from './ui';

export const opts = (t: (k: Key) => string, prefix: string, values: string[]) => values.map((v) => [v, t(`${prefix}.${v}` as Key)] as const);
export const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
export const FREQUENCIES = ['weekly', 'biweekly', 'monthly'];
const VENUES = ['hall', 'office', 'temple', 'church', 'school', 'home', 'open'];
export function VenueField({ value, onChange, hint }: { value: string; onChange: (v: string) => void; hint?: string }) { const { t } = useI18n(); return <Suggest label={t('f.venue')} hint={hint} value={value} onChange={onChange} options={VENUES.map((x) => t(`venue.${x}` as Key))} />; }
export const useBranches = () => useApi<any[]>('/branches').data ?? [];
export const useCentres = (branchId?: string | number) => useApi(`/centres${qs({ pageSize: 500, branchId })}`).data?.items ?? [];

/** District, then a town from the usual list or anything typed in. */
export function PlaceFields({ district, city, onChange, districts }: { district: string; city: string; onChange: (v: { district?: string; city?: string }) => void; districts?: string[] }) {
  const { t } = useI18n(), all = Object.values(useApi<Record<string, string[]>>('/branches/locations').data ?? {}).flat(), towns = useApi<Record<string, string[]>>('/branches/towns').data ?? {};
  return <><Select label={t('f.district')} blank={t('choose')} value={district} onChange={(x) => onChange({ district: x })} options={opts(t, 'district', districts ?? all)} /><Suggest label={t('f.town')} value={city} onChange={(x) => onChange({ city: x })} options={towns[district] ?? []} /></>;
}
export function ClientForm({ client }: { client?: any }) {
  const { t, lang } = useI18n(), me = useMe(), router = useRouter(), qc = useQueryClient(), toast = useToast(), s = useSubmit(), branches = useBranches();
  const [v, set] = useState({ nic: '', firstName: '', lastName: '', phone: '', email: '', birthDate: '', gender: 'female', address: '', district: '', city: '', occupation: '', monthlyIncome: null as number | null, smsOptIn: true, language: lang as string, branchId: String(me.branchId ?? ''), status: 'active', ...Object.fromEntries(Object.entries(client ?? {}).filter(([, x]) => x !== null)), centreId: String(client?.centreId ?? ''), privacyNoticeOn: client?.privacyNoticeOn ?? null }) as [any, any];
  const up = (k: string) => (x: any) => set((o: any) => ({ ...o, [k]: x })), centres = useCentres(v.branchId);
  const nic = (x: string) => { const r = readNic(x); set((o: any) => ({ ...o, nic: x, ...(r ? { birthDate: r.birthDate, gender: r.gender } : {}) })); };
  const save = () => s.run(async () => {
    const body = { nic: v.nic, firstName: v.firstName, lastName: v.lastName, phone: v.phone, email: v.email, birthDate: v.birthDate || null, gender: v.gender, address: v.address, district: v.district || null, city: v.city, occupation: v.occupation, monthlyIncome: v.monthlyIncome, language: v.language, smsOptIn: v.smsOptIn, privacyNoticeOn: v.privacyNoticeOn, branchId: Number(v.branchId), centreId: v.centreId ? Number(v.centreId) : null, status: v.status };
    const r = client ? await api(`/clients/${client.id}`, { method: 'PUT', body }) : await api('/clients', { body });
    await qc.invalidateQueries(); toast(t('saved')); router.push(`/clients/${r.id}`);
  });
  return <form onSubmit={(e) => { e.preventDefault(); save(); }}><Sheet><div className="fields">
    <Text label={t('f.nic')} hint={t('client.nic_hint')} error={s.fields.nic} required value={v.nic} onChange={nic} autoComplete="off" /><Text label={t('f.first_name')} error={s.fields.firstName} required value={v.firstName} onChange={up('firstName')} /><Text label={t('f.last_name')} error={s.fields.lastName} required value={v.lastName} onChange={up('lastName')} />
    <Text label={t('f.phone')} type="tel" error={s.fields.phone} required value={v.phone} onChange={up('phone')} /><Text label={t('f.birth_date')} type="date" max={addDays(today(), -1)} error={s.fields.birthDate} value={v.birthDate} onChange={up('birthDate')} /><Select label={t('f.gender')} value={v.gender} onChange={up('gender')} options={opts(t, 'gender', ['female', 'male', 'other'])} />
    <Text label={t('f.address')} value={v.address} onChange={up('address')} /><PlaceFields district={v.district} city={v.city} onChange={(x) => set((o: any) => ({ ...o, ...x }))} /><Text label={t('f.occupation')} value={v.occupation} onChange={up('occupation')} /><Money label={t('f.monthly_income')} value={v.monthlyIncome} onChange={up('monthlyIncome')} />
    <Text label={t('f.email_optional')} type="email" error={s.fields.email} value={v.email} onChange={up('email')} /><Select label={t('client.language')} hint={t('client.language_hint')} value={v.language} onChange={up('language')} options={Object.entries(LANG_NAMES)} />
    <Select label={t('f.branch')} required disabled={Boolean(me.branchId || client)} blank={t('choose')} value={v.branchId} onChange={(x) => set((o: any) => ({ ...o, branchId: x, centreId: '' }))} options={branches.map((b) => [b.id, b.name])} /><Select label={t('f.centre')} blank={t('none')} value={v.centreId} onChange={up('centreId')} options={centres.filter((c: any) => (c.isActive && !c.suspended) || String(c.id) === v.centreId).map((c: any) => [c.id, `${c.name} (${c.code})`])} />
    {client && <Select label={t('f.status')} value={v.status} onChange={up('status')} options={opts(t, 'st', ['active', 'inactive', 'blacklisted'])} />}
    <Check label={t('client.sms')} checked={v.smsOptIn} onChange={up('smsOptIn')} /><Check label={t('client.privacy')} checked={Boolean(v.privacyNoticeOn)} onChange={(x) => up('privacyNoticeOn')(x ? client?.privacyNoticeOn ?? today() : null)} />
  </div><FormError text={s.error} /><div className="foot"><button className="btn primary" disabled={s.busy}>{t(client ? 'save' : 'client.add')}</button><button type="button" className="btn" onClick={() => router.back()}>{t('cancel')}</button></div></Sheet></form>;
}

export const centreStatus = (c: { isActive: boolean; suspended: boolean }) => (!c.isActive ? 'inactive' : c.suspended ? 'suspended' : 'active');
export function CentreForm({ centre }: { centre?: any }) {
  const { t } = useI18n(), me = useMe(), router = useRouter(), qc = useQueryClient(), toast = useToast(), s = useSubmit(), branches = useBranches(), officers = useApi<any[]>('/users/officers').data ?? [];
  const [v, set] = useState<any>({ code: '', name: '', branchId: String(me.branchId ?? ''), meetingFrequency: 'weekly', meetingDay: 'monday', meetingTime: '10:00', meetingMinutes: 60, ...centre, venue: centre?.venue ?? '', description: centre?.description ?? '', status: centre ? centreStatus(centre) : 'active', officerId: String(centre?.officerId ?? ''), backupOfficerId: String(centre?.backupOfficerId ?? ''), latitude: centre?.latitude ?? null, longitude: centre?.longitude ?? null });
  const up = (k: string) => (x: any) => set((o: any) => ({ ...o, [k]: x })), [gps, setGps] = useState('');
  const locate = () => { setGps(t('gps.finding')); if (!navigator.geolocation) return setGps(t('gps.failed')); navigator.geolocation.getCurrentPosition((p) => { set((o: any) => ({ ...o, latitude: p.coords.latitude, longitude: p.coords.longitude })); setGps(''); }, () => setGps(t('gps.failed')), { enableHighAccuracy: true, timeout: 15000 }); };
  const save = () => s.run(async () => {
    const body = { code: v.code, name: v.name, branchId: Number(v.branchId), officerId: v.officerId ? Number(v.officerId) : null, meetingFrequency: v.meetingFrequency, meetingDay: v.meetingDay, meetingTime: v.meetingTime, venue: v.venue, latitude: v.latitude, longitude: v.longitude, backupOfficerId: v.backupOfficerId ? Number(v.backupOfficerId) : null, description: v.description, meetingMinutes: Number(v.meetingMinutes), isActive: v.status !== 'inactive', suspended: v.status === 'suspended' };
    const r = centre ? await api(`/centres/${centre.id}`, { method: 'PUT', body }) : await api('/centres', { body });
    await qc.invalidateQueries(); toast(t('saved')); router.push(`/centres/${r.id}`);
  });
  return <form onSubmit={(e) => { e.preventDefault(); save(); }}><Sheet><div className="fields">
    <Text label={t('f.code')} error={s.fields.code} required value={v.code} onChange={up('code')} /><Text label={t('f.name')} eg="centre" error={s.fields.name} required value={v.name} onChange={up('name')} /><Select label={t('f.branch')} required disabled={Boolean(me.branchId)} blank={t('choose')} value={v.branchId} onChange={(x) => set((o: any) => ({ ...o, branchId: x, officerId: '', backupOfficerId: '' }))} options={branches.map((b) => [b.id, b.name])} />
    <Select label={t('f.officer')} blank={t('none')} value={v.officerId} onChange={up('officerId')} options={officers.filter((o) => !v.branchId || o.branchId === Number(v.branchId)).map((o) => [o.id, o.name])} /><Select label={t('centre.backup')} hint={t('centre.backup_hint')} blank={t('none')} value={v.backupOfficerId} onChange={up('backupOfficerId')} options={officers.filter((o) => (!v.branchId || o.branchId === Number(v.branchId)) && String(o.id) !== v.officerId).map((o) => [o.id, o.name])} /><Select label={t('centre.frequency')} value={v.meetingFrequency} onChange={up('meetingFrequency')} options={opts(t, 'freq', FREQUENCIES)} /><Select label={t('centre.day')} value={v.meetingDay} onChange={up('meetingDay')} options={opts(t, 'day', DAYS)} />
    <Text label={t('f.time')} type="time" error={s.fields.meetingTime} required value={v.meetingTime} onChange={up('meetingTime')} /><Text label={t('centre.length')} type="number" min={10} max={480} required value={String(v.meetingMinutes)} onChange={up('meetingMinutes')} /><VenueField value={v.venue} onChange={up('venue')} /><Text label={t('f.description')} value={v.description} onChange={up('description')} />
    <div className="field wide"><span>{t('gps.venue')}</span><div className="actions"><button type="button" className="btn" onClick={locate}><LocateFixed size={17} aria-hidden />{t('gps.use_here')}</button><span role="status">{gps || (v.latitude !== null ? `${v.latitude.toFixed(5)}, ${v.longitude.toFixed(5)}` : t('gps.not_set'))}</span></div><small className="soft">{t('gps.venue_hint')}</small></div>
    {centre && <Select label={t('f.status')} hint={v.status === 'suspended' ? t('centre.suspended_hint') : undefined} value={v.status} onChange={up('status')} options={opts(t, 'st', ['active', 'suspended', 'inactive'])} />}
  </div><FormError text={s.error} /><div className="foot"><button className="btn primary" disabled={s.busy}>{t(centre ? 'save' : 'centre.add')}</button><button type="button" className="btn" onClick={() => router.back()}>{t('cancel')}</button></div></Sheet></form>;
}
