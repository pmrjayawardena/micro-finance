'use client';
import { useI18n } from '@/i18n';
import { VenueField } from './people-forms';
import { Area, Select, Text, useApi } from './ui';

export type Plan = { heldOn: string; startTime: string; endTime: string; officerId: string; venue: string; notes: string };
/** What the server expects: empty boxes mean the centre's usual officer and venue. */
export const planBody = (p: Plan) => ({ ...p, endTime: p.endTime || null, officerId: p.officerId ? Number(p.officerId) : null });
export const addMinutes = (time: string, n: number) => { const [h, m] = time.split(':').map(Number), at = h * 60 + m + n; return at < 1440 ? `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}` : ''; };
export function PlanFields({ value: v, set, centre, fields }: { value: Plan; set: (p: Plan) => void; centre?: { branchId?: number; officerName?: string | null; venue?: string | null }; fields: Record<string, string> }) {
  const { t } = useI18n(), officers = (useApi<any[]>('/users/officers').data ?? []).filter((o) => !centre?.branchId || !o.branchId || o.branchId === centre.branchId), up = (k: keyof Plan) => (x: string) => set({ ...v, [k]: x });
  return <><Text label={t('f.date')} type="date" required value={v.heldOn} onChange={up('heldOn')} /><Text label={t('f.time')} type="time" required value={v.startTime} onChange={up('startTime')} /><Text label={t('f.ends')} type="time" error={fields.endTime} value={v.endTime} onChange={up('endTime')} />
    <Select label={t('meeting.officer')} blank={centre?.officerName ? t('meeting.usual_officer', { name: centre.officerName }) : t('none')} value={v.officerId} onChange={up('officerId')} options={officers.map((o) => [o.id, o.name])} /><VenueField value={v.venue} onChange={up('venue')} hint={centre?.venue ? t('meeting.usual_venue', { venue: centre.venue }) : undefined} /><Area label={t('f.notes')} value={v.notes} onChange={up('notes')} /></>;
}
