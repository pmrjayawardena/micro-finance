'use client';
import { useI18n } from '@/i18n';
import { Select, Text } from './ui';
import { useBranches, useCentres } from './people-forms';
import { useMe } from './shell';
export type Range = { from: string; to: string; branchId: string; centreId: string };
export function RangeFilter({ value, set, dates = true, children }: { value: Range; set: (r: Range) => void; dates?: boolean; children?: React.ReactNode }) {
  const { t } = useI18n(), me = useMe(), branches = useBranches(), centres = useCentres(value.branchId);
  return <div className="filters">{dates && <><Text label={t('from')} type="date" max={value.to} value={value.from} onChange={(from) => from && set({ ...value, from })} /><Text label={t('to')} type="date" min={value.from} value={value.to} onChange={(to) => to && set({ ...value, to })} /></>}{!me.branchId && <Select label={t('f.branch')} blank={t('all')} value={value.branchId} onChange={(branchId) => set({ ...value, branchId, centreId: '' })} options={branches.map((b) => [b.id, b.name])} />}<Select label={t('f.centre')} blank={t('all')} value={value.centreId} onChange={(centreId) => set({ ...value, centreId })} options={centres.map((c: any) => [c.id, c.name])} />{children}</div>;
}
