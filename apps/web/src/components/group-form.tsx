'use client';
import { useI18n } from '@/i18n';
import { DAYS, opts, VenueField } from './people-forms';
import { Select, Text } from './ui';
export type OwnMeeting = { description: string; meetingDay: string; meetingTime: string; venue: string };
export const groupBody = (o: OwnMeeting) => ({ description: o.description, meetingDay: o.meetingDay || null, meetingTime: o.meetingDay ? o.meetingTime || null : null, venue: o.meetingDay ? o.venue : null });
/** Most groups meet with their centre; some also meet on a day of their own. */
export function GroupMeeting({ value: v, set }: { value: OwnMeeting; set: (o: OwnMeeting) => void }) {
  const { t } = useI18n(), up = (k: keyof OwnMeeting) => (x: string) => set({ ...v, [k]: x });
  return <><Text label={t('f.description')} eg="group_text" value={v.description} onChange={up('description')} /><Select label={t('group.own_day')} blank={t('group.with_centre')} value={v.meetingDay} onChange={up('meetingDay')} options={opts(t, 'day', DAYS)} />{v.meetingDay && <><Text label={t('f.time')} type="time" value={v.meetingTime} onChange={up('meetingTime')} /><VenueField value={v.venue} onChange={up('venue')} /></>}</>;
}
