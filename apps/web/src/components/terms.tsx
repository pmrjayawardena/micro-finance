'use client';
import { useI18n } from '@/i18n';
import type { Key } from '@/i18n/messages';
import { opts } from './people-forms';
import { Select, Text } from './ui';

export const REPAID = ['daily', 'weekly', 'biweekly', 'monthly'];
/** A loan's length and rhythm as typed. The number counts months or installments, by unit. */
export type Terms = { term: string; unit: string; freq: string; days: string };
export const termsOf = (x: any): Terms => ({ term: String(x.termCount ?? x.termMonths ?? 12), unit: x.termCount ? 'installments' : 'months', freq: x.frequency ?? 'weekly', days: String(x.dailyDays ?? 6) });
export const termsOk = (v: Terms) => Number.isInteger(Number(v.term)) && Number(v.term) > 0 && Number(v.term) <= (v.unit === 'months' ? 120 : 1000);
/** Months are always sent; the server works out the nearest when the length is a number of installments. */
export const termsBody = (v: Terms) => ({ frequency: v.freq, dailyDays: Number(v.days), ...(v.unit === 'months' ? { termMonths: Number(v.term) } : { termMonths: 1, termCount: Number(v.term) }) });
export function TermFields({ value: v, set, error }: { value: Terms; set: (t: Terms) => void; error?: string }) {
  const { t } = useI18n(), up = (k: keyof Terms) => (x: string) => set({ ...v, [k]: x });
  return <><Select label={t('f.frequency')} value={v.freq} onChange={up('freq')} options={opts(t, 'freq', REPAID)} />{v.freq === 'daily' && <Select label={t('f.daily_days')} value={v.days} onChange={up('days')} options={opts(t, 'days', ['7', '6', '5'])} />}<Text label={t('f.term')} type="number" min={1} max={v.unit === 'months' ? 120 : 1000} required error={error} value={v.term} onChange={up('term')} /><Select label={t('term.unit')} value={v.unit} onChange={up('unit')} options={opts(t, 'unit', ['installments', 'months'])} /></>;
}
export const BASES = ['year', 'month', 'loan'];
/** Short texts for a loan's or product's rate and length, always saying what the rate is for. */
export function useTermText() {
  const { t, f } = useI18n();
  return { rate: (bps: number, basis: string) => t(`rate.${basis}` as Key, { rate: f.rate(bps) }), term: (x: { termCount?: number | null; termMonths: number }) => (x.termCount ? t('term.count', { n: x.termCount }) : t('term.months', { n: x.termMonths })), freq: (x: { frequency: string; dailyDays: number }) => t(`freq.${x.frequency}` as Key) + (x.frequency === 'daily' ? `, ${t(`days.${x.dailyDays}` as Key)}` : '') };
}
