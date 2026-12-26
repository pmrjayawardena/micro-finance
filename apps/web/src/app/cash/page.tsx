'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useMe } from '@/components/shell';
import { Area, Dialog, Facts, FormError, Head, Loaded, Money, Person, Sheet, Table, Text, useApi, useSubmit, useToast } from '@/components/ui';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { today } from '@/lib/format';
export default function Cash() {
  const { t, f } = useI18n(), me = useMe(), [day, setDay] = useState(today()), [one, setOne] = useState<any>(null), signed = (n: number) => `${n < 0 ? '−' : '+'}${f.money(Math.abs(n))}`;
  return <><Head title={t('nav.cash')} sub={t('cash.sub')} /><div className="filters"><Text label={t('f.date')} type="date" max={today()} value={day} onChange={(v) => v && setDay(v)} /></div>
    <Sheet flush><Loaded q={useApi(`/cash-counts?day=${day}`)}>{(d) => <Table<any> rows={d.items} empty={t('cash.none')} columns={[{ head: t('f.officer'), cell: (r) => <Person name={r.name} /> }, { head: t('f.branch'), cell: (r) => r.branchName ?? t('staff.head_office') }, { head: t('cash.expected'), num: true, cell: (r) => <>{f.money(r.expected)}<br /><span className="soft small">{t('rep.n_receipts', { n: r.receipts })}</span></> }, { head: t('cash.counted'), num: true, cell: (r) => (r.counted === null ? '–' : <>{f.money(r.counted)}<br /><span className="soft small">{r.countedByName}</span></>) }, { head: t('cash.difference'), cell: (r) => r.counted === null ? '–' : <>{r.counted === r.expected ? <span className="badge good">{t('cash.ok')}</span> : <span className="badge bad">{signed(r.counted - r.expected)}</span>}{r.expectedThen !== r.expected && <><br /><span className="late small">{t('cash.changed')}</span></>}{r.note && <><br /><span className="soft small">{r.note}</span></>}</> }, { head: '', num: true, cell: (r) => r.id !== me.id && <button className={`btn ${r.counted === null ? 'primary' : ''}`} onClick={() => setOne(r)}>{t(r.counted === null ? 'cash.count' : 'cash.again')}</button> }]} />}</Loaded></Sheet>{one && <Count r={one} day={day} onClose={() => setOne(null)} />}</>;
}
function Count({ r, day, onClose }: { r: any; day: string; onClose: () => void }) {
  const { t, f } = useI18n(), s = useSubmit(), qc = useQueryClient(), toast = useToast(), [counted, setCounted] = useState<number | null>(null), [note, setNote] = useState(r.note ?? ''), off = counted !== null && counted !== r.expected;
  return <Dialog title={t('cash.count')} onClose={onClose}><form style={{ display: 'grid', gap: 16 }} onSubmit={(e) => { e.preventDefault(); if (counted === null) return s.setError(t('err.INVALID_AMOUNT')); s.run(async () => { await api('/cash-counts', { body: { officerId: r.id, day, counted, note: off ? note : '' } }); await qc.invalidateQueries(); toast(t('saved')); onClose(); }); }}><Facts items={[[t('f.officer'), r.name], [t('f.date'), f.date(day)], [t('cash.expected'), f.money(r.expected)]]} /><Money label={t('cash.counted')} required value={counted} onChange={setCounted} />{off && <Area label={t('cash.why')} required value={note} onChange={setNote} />}<FormError text={s.error} /><footer><button className="btn primary" disabled={s.busy}>{t('save')}</button></footer></form></Dialog>;
}
