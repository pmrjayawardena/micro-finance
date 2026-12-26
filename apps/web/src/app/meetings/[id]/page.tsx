'use client';
import { useQueryClient } from '@tanstack/react-query';
import { LocateFixed } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Documents } from '@/components/documents';
import { type Plan, planBody, PlanFields } from '@/components/meeting-form';
import { useCan } from '@/components/shell';
import { Area, Avatar, Confirm, Dialog, Facts, FormError, Head, Loaded, Money, Person, Sheet, Status, Table, Text, useApi, useSubmit, useToast } from '@/components/ui';
import { useI18n } from '@/i18n';
import type { Key } from '@/i18n/messages';
import { api, ApiError } from '@/lib/api';
import { today } from '@/lib/format';

type Mark = 'present' | 'late' | 'absent';
export default function Meeting() {
  const { id } = useParams(), { t, f } = useI18n(), can = useCan(), router = useRouter(), qc = useQueryClient(), toast = useToast(), [modal, setModal] = useState<'cancel' | 'edit' | 'correct' | null>(null);
  return <Loaded q={useApi(`/meetings/${id}`)}>{(m) => { const open = m.status === 'scheduled' && can('meetings.write'); return <><Head title={m.centreName} sub={<>{f.date(m.heldOn)}, {m.startTime}{m.endTime ? `–${m.endTime}` : ''}{m.venue ? `, ${m.venue}` : ''} <Status value={m.status} /></>}>{open && <><button className="btn" onClick={() => setModal('edit')}>{t('meeting.change')}</button><button className="btn danger" onClick={() => setModal('cancel')}>{t('meeting.cancel')}</button></>}{m.status === 'completed' && can('meetings.write') && <button className="btn" onClick={() => setModal('correct')}>{t('meeting.correct')}</button>}</Head>
    {m.status === 'scheduled' ? (open && m.heldOn <= today() ? <CollectionSheet key={m.heldOn} m={m} /> : <div className="note">{t('meeting.not_yet')}</div>) : <Done m={m} />}
    {m.status !== 'cancelled' && <Documents owner="meeting" id={m.id} />}{modal === 'correct' && <Correct m={m} onClose={() => setModal(null)} />}
    {modal === 'cancel' && <Confirm title={t('meeting.cancel')} text={t('meeting.cancel_text')} reason={t('reason')} action={t('meeting.cancel')} danger onClose={() => setModal(null)} onRun={async (reason) => { await api(`/meetings/${id}/cancel`, { body: { reason } }); await qc.invalidateQueries(); toast(t('saved')); router.push('/meetings'); }} />}{modal === 'edit' && <Move m={m} onClose={() => setModal(null)} />}</>; }}</Loaded>;
}
function Move({ m, onClose }: { m: any; onClose: () => void }) {
  const { t } = useI18n(), s = useSubmit(), qc = useQueryClient(), centre = useApi(`/centres/${m.centreId}`).data, [plan, setPlan] = useState<Plan>({ heldOn: m.heldOn, startTime: m.startTime, endTime: m.endTime ?? '', officerId: String(m.officerId ?? ''), venue: m.plannedVenue ?? '', notes: m.notes ?? '' });
  return <Dialog title={t('meeting.change')} onClose={onClose}><form style={{ display: 'grid', gap: 16 }} onSubmit={(e) => { e.preventDefault(); s.run(async () => { await api(`/meetings/${m.id}`, { method: 'PUT', body: planBody(plan) }); await qc.invalidateQueries(); onClose(); }); }}><PlanFields value={plan} set={setPlan} centre={centre} fields={s.fields} /><FormError text={s.error} /><footer><button className="btn primary" disabled={s.busy}>{t('save')}</button></footer></form></Dialog>;
}
const MARKS = ['present', 'late', 'absent'] as const;
function MarkChoice({ id, name, value, onChange }: { id: number; name: string; value: Mark; onChange: (v: Mark) => void }) {
  const { t } = useI18n();
  return <div className="choice" role="radiogroup" aria-label={`${t('attendance')} ${name}`}>{MARKS.map((v) => <label key={v} className={v}><input type="radio" name={`a${id}`} checked={value === v} onChange={() => onChange(v)} /><span>{t(`st.${v}` as Key)}</span></label>)}</div>;
}
/** Time of arrival for someone late, and a note for anyone who needs one. */
function MarkExtras({ name, mark, arrived, note, set }: { name: string; mark: Mark; arrived?: string; note?: string; set: (v: { arrived?: string; note?: string }) => void }) {
  const { t } = useI18n(), [open, setOpen] = useState(Boolean(note));
  return <div className="extras">{mark === 'late' && <input type="time" aria-label={`${t('meeting.arrived')} ${name}`} title={t('meeting.arrived')} value={arrived ?? ''} onChange={(e) => set({ arrived: e.target.value })} />}{open ? <input type="text" maxLength={200} aria-label={`${t('f.notes')} ${name}`} placeholder={t('f.notes')} value={note ?? ''} onChange={(e) => set({ note: e.target.value })} /> : <button type="button" className="btn quiet" onClick={() => setOpen(true)}>{t('meeting.add_note')}</button>}</div>;
}
function Correct({ m, onClose }: { m: any; onClose: () => void }) {
  const { t } = useI18n(), s = useSubmit(), qc = useQueryClient(), toast = useToast(), [rows, setRows] = useState<any[]>(m.attendance), [notes, setNotes] = useState(m.notes ?? ''), [issues, setIssues] = useState(m.issues ?? ''), put = (id: number, x: any) => setRows((l) => l.map((r) => (r.id === id ? { ...r, ...x } : r)));
  return <Dialog big title={t('meeting.correct')} onClose={onClose}><form style={{ display: 'grid', gap: 16 }} onSubmit={(e) => { e.preventDefault(); s.run(async () => { await api(`/meetings/${m.id}/attendance`, { method: 'PUT', body: { notes, issues, attendance: rows.map((r) => ({ clientId: r.id, status: r.status, arrivedAt: r.arrivedAt || null, note: r.note })) } }); await qc.invalidateQueries(); toast(t('saved')); onClose(); }); }}><p className="soft">{t('meeting.correct_text')}</p>
    <ul className="correct">{rows.map((r) => <li key={r.id}><strong>{r.name}</strong><MarkChoice id={r.id} name={r.name} value={r.status} onChange={(status) => put(r.id, { status })} /><MarkExtras name={r.name} mark={r.status} arrived={r.arrivedAt} note={r.note} set={(x) => put(r.id, { ...(x.arrived !== undefined ? { arrivedAt: x.arrived } : {}), ...(x.note !== undefined ? { note: x.note } : {}) })} /></li>)}</ul>
    <Area label={t('f.notes')} value={notes} onChange={setNotes} /><Area label={t('meeting.issues')} value={issues} onChange={setIssues} /><FormError text={s.error} /><footer><button className="btn primary" disabled={s.busy}>{t('save')}</button></footer></form></Dialog>;
}
function Done({ m }: { m: any }) {
  const { t, f } = useI18n(), total = m.collections.filter((c: any) => !c.reversedOn).reduce((s: number, c: any) => s + c.amount, 0), away = m.distanceMetres !== null && m.distanceMetres > m.radiusMetres;
  return <><Sheet title={t('details')}><Facts items={[[t('meeting.by'), m.conductedByName], [t('collected'), f.money(total)], [t('attendance'), `${m.attendance.filter((a: any) => a.status !== 'absent').length} / ${m.attendance.length}`], [t('gps.distance'), m.distanceMetres !== null && <span className={away ? 'late' : ''}>{t('gps.metres', { n: m.distanceMetres })}</span>], [t('gps.map'), m.latitude !== null && <a key="g" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${m.latitude},${m.longitude}`}>{m.latitude.toFixed(5)}, {m.longitude.toFixed(5)}</a>], [t('f.notes'), m.notes], [t('meeting.issues'), m.issues && <span style={{ whiteSpace: 'pre-line' }}>{m.issues}</span>]]} /></Sheet>
    <div className="cols"><Sheet flush title={t('attendance')}><Table<any> rows={m.attendance} href={(a) => `/clients/${a.id}`} columns={[{ head: t('f.name'), cell: (a) => <Person name={a.name} /> }, { head: t('f.status'), cell: (a) => <><Status value={a.status} />{a.arrivedAt && <span className="soft small"> {a.arrivedAt}</span>}{a.note && <><br /><span className="soft small">{a.note}</span></>}</> }]} /></Sheet><Sheet flush title={t('collected')}><Table<any> rows={m.collections} href={(c) => `/loans/${c.loanId}`} columns={[{ head: t('f.loan_no'), cell: (c) => c.loanNumber }, { head: t('f.receipt'), cell: (c) => <Link href={`/receipts/${c.id}`}>{c.receiptNo}</Link> }, { head: t('f.amount'), num: true, cell: (c) => (c.reversedOn ? <Status value="reversed" /> : f.money(c.amount)) }]} /></Sheet></div></>;
}

/** The officer's screen at the meeting: attendance and money for every member on one sheet. */
type Extra = { arrived?: string; note?: string };
type Draft = { extras?: Record<number, Extra>; marks: Record<number, Mark>; paid: Record<number, number | null>; notes: string; issues: string; at: number };
const draftKey = (id: number) => `sheet-${id}`;
/** Entries live in this browser until the server has them, so a lost signal or a closed tab loses nothing. Only ids and amounts are kept, for three days. */
function readDraft(m: any): Draft | null {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith('sheet-') && Date.now() - (JSON.parse(localStorage.getItem(k)!).at ?? 0) > 3 * 86_400_000) localStorage.removeItem(k);
    return JSON.parse(localStorage.getItem(draftKey(m.id)) ?? 'null');
  } catch { return null; }
}
const pickKnown = <T,>(base: Record<number, T>, saved?: Record<number, T>) => Object.fromEntries(Object.entries(base).map(([k, v]) => [k, saved && k in saved ? saved[Number(k)] : v])) as Record<number, T>;
function CollectionSheet({ m }: { m: any }) {
  const { t, f } = useI18n(), qc = useQueryClient(), toast = useToast(), s = useSubmit(), can = useCan();
  const [draft] = useState(() => readDraft(m)), [touched, setTouched] = useState(Boolean(draft));
  const [marks, setMarks] = useState<Record<number, Mark>>(() => pickKnown<Mark>(Object.fromEntries(m.sheet.members.map((x: any) => [x.id, 'present'])), draft?.marks));
  const [paid, setPaid] = useState<Record<number, number | null>>(() => pickKnown<number | null>(Object.fromEntries(m.sheet.loans.map((l: any) => [l.id, l.due])), draft?.paid));
  const [extras, setExtras] = useState<Record<number, Extra>>(draft?.extras ?? {}), [find, setFind] = useState('');
  const [notes, setNotes] = useState(draft?.notes ?? m.notes ?? ''), [issues, setIssues] = useState(draft?.issues ?? ''), [gps, setGps] = useState<any>(null), [gpsText, setGpsText] = useState(''), [ask, setAsk] = useState(false);
  const total = Object.values(paid).reduce<number>((a, b) => a + (b ?? 0), 0), due = m.sheet.loans.reduce((a: number, l: any) => a + l.due, 0), over = m.sheet.loans.filter((l: any) => (paid[l.id] ?? 0) > l.outstanding), invalid = Object.values(paid).some((v) => v === null);
  useEffect(() => { if (touched) try { localStorage.setItem(draftKey(m.id), JSON.stringify({ extras, marks, paid, notes, issues, at: Date.now() } satisfies Draft)); } catch { /* storage is full or blocked */ } }, [touched, extras, marks, paid, notes, issues, m.id]);
  const mark = (id: number, v: Mark) => { setMarks({ ...marks, [id]: v }); if (v === 'absent') setPaid((p) => ({ ...p, ...Object.fromEntries(m.sheet.loans.filter((l: any) => l.clientId === id).map((l: any) => [l.id, 0])) })); };
  const markAll = (v: Mark) => { setTouched(true); setMarks(Object.fromEntries(m.sheet.members.map((x: any) => [x.id, v]))); const own = m.sheet.loans.filter((l: any) => l.clientId); setPaid((p) => ({ ...p, ...Object.fromEntries(own.map((l: any) => [l.id, v === 'absent' ? 0 : l.due])) })); };
  const seen = m.sheet.members.filter((p: any) => `${p.name} ${p.code} ${p.groupName ?? ''}`.toLowerCase().includes(find.trim().toLowerCase()));
  const locate = () => { setGpsText(t('gps.finding')); if (!navigator.geolocation) return setGpsText(t('gps.failed')); navigator.geolocation.getCurrentPosition((p) => { setGps({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy }); setGpsText(t(p.coords.accuracy > 100 ? 'gps.poor' : 'gps.saved', { n: Math.round(p.coords.accuracy) })); }, () => setGpsText(t('gps.failed')), { enableHighAccuracy: true, timeout: 15000 }); };
  const forget = () => { setTouched(false); try { localStorage.removeItem(draftKey(m.id)); } catch { /* nothing kept */ } };
  const send = async () => { setTouched(true); const r = await api(`/meetings/${m.id}/complete`, { body: { notes, issues, gps, attendance: Object.entries(marks).map(([clientId, status]) => ({ clientId: Number(clientId), status, arrivedAt: extras[Number(clientId)]?.arrived || null, note: extras[Number(clientId)]?.note ?? '' })), collections: Object.entries(paid).filter(([, a]) => a).map(([loanId, amount]) => ({ loanId: Number(loanId), amount })) } }).catch(async (e) => { if (e instanceof ApiError && e.code === 'OFFLINE') throw new ApiError(0, 'OFFLINE_DRAFT');
    // The first try reached the server but its answer was lost: the meeting is already saved.
    if (e instanceof ApiError && e.code === 'MEETING_LOCKED') { forget(); await qc.invalidateQueries(); } throw e; }); forget(); await qc.invalidateQueries(); toast(t('meeting.saved', { amount: f.money(r.collected) })); };
  const cash = (l: any) => <div key={l.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 140px', gap: 12, alignItems: 'end', padding: '4px 0' }}><span className="small"><Link href={`/loans/${l.id}`}>{l.number}</Link><br /><span className={l.overdue ? 'late' : 'soft'}>{t('due')} {f.money(l.due)}</span></span><Money label={t('received')} value={paid[l.id]} onChange={(v) => setPaid((p) => ({ ...p, [l.id]: v }))} error={(paid[l.id] ?? 0) > l.outstanding ? t('max_x', { amount: f.money(l.outstanding) }) : undefined} /></div>;
  const groupLoans = m.sheet.loans.filter((l: any) => l.type === 'group');
  return <div style={{ display: 'grid', gap: 20 }} onInputCapture={() => setTouched(true)}><div className="note">{t(draft ? 'draft.back' : 'meeting.sheet_hint')} {t('draft.kept')}</div>
    {groupLoans.length > 0 && <Sheet title={t('loan.group_loans')}>{groupLoans.map((l: any) => <div key={l.id}><strong>{l.groupName}</strong>{cash(l)}</div>)}</Sheet>}
    <Sheet flush title={t('members')} actions={m.sheet.members.length > 0 && <><button type="button" className="btn" onClick={() => markAll('present')}>{t('meeting.all_present')}</button><button type="button" className="btn" onClick={() => markAll('absent')}>{t('meeting.all_absent')}</button></>}>{m.sheet.members.length > 12 && <div className="pad"><Text label={t('meeting.find')} type="search" value={find} onChange={setFind} /></div>}{m.sheet.members.length ? <div className="marks"><table><thead><tr><th>{t('f.name')}</th><th>{t('attendance')}</th><th style={{ width: '46%' }}>{t('nav.loans')}</th></tr></thead><tbody>{seen.map((p: any) => <tr key={p.id}><td><span className="person"><Avatar name={p.name} /><span><strong>{p.name}</strong><br /><span className="soft small">{p.groupName ?? p.code}</span></span></span></td><td><MarkChoice id={p.id} name={p.name} value={marks[p.id]} onChange={(v) => mark(p.id, v)} /><MarkExtras name={p.name} mark={marks[p.id]} {...extras[p.id]} set={(x) => setExtras((o) => ({ ...o, [p.id]: { ...o[p.id], ...x } }))} /></td><td>{m.sheet.loans.filter((l: any) => l.clientId === p.id).map(cash)}</td></tr>)}</tbody></table></div> : <p className="empty">{t('centre.no_members')}</p>}</Sheet>
    <Sheet><div className="fields"><Area label={t('f.notes')} value={notes} onChange={setNotes} /><Area label={t('meeting.issues')} value={issues} onChange={setIssues} /></div><div className="actions" style={{ marginTop: 14 }}><button type="button" className="btn" onClick={locate}><LocateFixed size={17} aria-hidden />{t('gps.record')}</button><span role="status">{gpsText}</span></div></Sheet>
    <Sheet stick><div className="head"><div><span className="soft">{t('meeting.total')}</span><p style={{ fontSize: '1.6rem', fontWeight: 700, color: 'var(--ink)' }}>{f.money(total)} <span className="soft small">{t('of_due', { amount: f.money(due) })}</span></p></div><button className="btn primary" disabled={s.busy || over.length > 0 || invalid || !can('repayments.create')} onClick={() => setAsk(true)}>{t('meeting.finish')}</button></div><FormError text={invalid ? t('err.INVALID_AMOUNT') : s.error} /></Sheet>
    {ask && <Confirm title={t('meeting.finish')} text={t('meeting.finish_text', { amount: f.money(total), n: Object.values(marks).filter((x) => x !== 'absent').length })} action={t('meeting.finish')} onClose={() => setAsk(false)} onRun={send} />}</div>;
}
