'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { addMinutes, type Plan, planBody, PlanFields } from '@/components/meeting-form';
import { useCentres } from '@/components/people-forms';
import { FormError, Head, Select, Sheet, useSubmit, useToast } from '@/components/ui';
import { useI18n } from '@/i18n';
import type { Key } from '@/i18n/messages';
import { api } from '@/lib/api';
import { nextWeekday, today } from '@/lib/format';

function Form() {
  const { t } = useI18n(), router = useRouter(), qc = useQueryClient(), toast = useToast(), s = useSubmit(), centres = useCentres(), [centreId, setCentre] = useState(useSearchParams().get('centre') ?? ''), [plan, setPlan] = useState<Plan>({ heldOn: today(), startTime: '10:00', endTime: '', officerId: '', venue: '', notes: '' });
  const c = centres.find((x: any) => x.id === Number(centreId));
  useEffect(() => { if (c) setPlan((p) => ({ ...p, heldOn: nextWeekday(c.meetingDay), startTime: c.meetingTime, endTime: addMinutes(c.meetingTime, c.meetingMinutes), officerId: '', venue: '' })); }, [c?.id]); // eslint-disable-line
  return <><Head title={t('meeting.add')} /><form onSubmit={(e) => { e.preventDefault(); s.run(async () => { const m = await api('/meetings', { body: { centreId: Number(centreId), ...planBody(plan) } }); await qc.invalidateQueries(); toast(t('saved')); router.push(`/meetings/${m.id}`); }); }}><Sheet><div className="fields"><Select label={t('f.centre')} required blank={t('choose')} hint={c && t('meeting.usual', { day: t(`day.${c.meetingDay}` as Key), time: c.meetingTime })} value={centreId} onChange={setCentre} options={centres.filter((x: any) => x.isActive).map((x: any) => [x.id, x.name])} /><PlanFields value={plan} set={setPlan} centre={c} fields={s.fields} /></div><FormError text={s.error} /><div className="foot"><button className="btn primary" disabled={s.busy}>{t('meeting.add')}</button><button type="button" className="btn" onClick={() => router.back()}>{t('cancel')}</button></div></Sheet></form></>;
}
export default function NewMeeting() { return <Suspense><Form /></Suspense>; }
