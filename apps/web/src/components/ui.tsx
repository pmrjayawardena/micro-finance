'use client';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { useI18n } from '@/i18n';
import { type Example, exampleFor } from '@/i18n/examples';
import type { Key } from '@/i18n/messages';
import { api, ApiError, type Page, qs } from '@/lib/api';
import { fromCents, toCents } from '@/lib/format';

// ---------------------------------------------------------------- data
export const useApi = <R = any,>(path: string | null) => useQuery<R, ApiError>({ queryKey: [path], queryFn: () => api<R>(path!), enabled: path !== null });
export function Loaded<R>({ q, children }: { q: UseQueryResult<R, ApiError>; children: (d: R) => React.ReactNode }) {
  const { t, errorText } = useI18n();
  if (q.data !== undefined) return <>{children(q.data)}</>;
  if (q.error) return <div className="note bad" role="alert">{errorText(q.error)} <button className="btn quiet" onClick={() => q.refetch()}>{t('retry')}</button></div>;
  return <div className="shimmer" role="status" aria-label={t('loading')}>{[70, 92, 84, 60].map((n) => <i key={n} style={{ width: `${n}%` }} />)}</div>;
}
const ToastContext = createContext<(s: string) => void>(() => {});
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [text, set] = useState(''), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = useCallback((s: string) => { set(s); clearTimeout(timer.current); timer.current = setTimeout(() => set(''), 4500); }, []);
  return <ToastContext value={show}>{children}<div role="status" aria-live="polite">{text && <div className="toast">{text}</div>}</div></ToastContext>;
}
export const useToast = () => useContext(ToastContext);

/** Submits, tracks progress and puts server errors next to the field they belong to. */
export function useSubmit() {
  const { errorText, fieldText } = useI18n();
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [fields, setFields] = useState<Record<string, string>>({}), running = useRef(false);
  const run = async (work: () => Promise<void>) => {
    if (running.current) return;
    running.current = true; setBusy(true); setError(''); setFields({});
    try { await work(); } catch (e) {
      setError(errorText(e));
      if (e instanceof ApiError) setFields(Object.fromEntries(e.fields.map((x) => [x.path.split('.')[0], fieldText(x.code)])));
    } finally { running.current = false; setBusy(false); }
  };
  return { busy, error, fields, run, setError };
}

// ---------------------------------------------------------------- layout
export function Head({ title, sub, face, photo, children }: { title: React.ReactNode; sub?: React.ReactNode; face?: string; photo?: string | null; children?: React.ReactNode }) {
  useEffect(() => { if (typeof title === 'string') document.title = title; }, [title]);
  return <div className="head"><div className="title">{face && <Avatar name={face} photo={photo} big />}<div><h1>{title}</h1>{sub && <p>{sub}</p>}</div></div>{children && <div className="actions no-print">{children}</div>}</div>;
}
export const Sheet = ({ title, actions, children, flush, stick }: { title?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; flush?: boolean; stick?: boolean }) =>
  <section className={`sheet${stick ? ' stick' : ''}`}>{title && <header><h2>{title}</h2>{actions && <div className="actions">{actions}</div>}</header>}{flush ? children : <div className="pad">{children}</div>}</section>;
export const Facts = ({ items }: { items: [string, React.ReactNode][] }) => <dl className="facts">{items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || v === 0 ? v : '–'}</dd></div>)}</dl>;
export const Figures = ({ items }: { items: { label: string; value: React.ReactNode; note?: React.ReactNode; bad?: boolean }[] }) =>
  <dl className="figures">{items.map((i) => <div key={i.label}><dt>{i.label}</dt><dd className={i.bad ? 'late' : ''}>{i.value}</dd>{i.note && <small>{i.note}</small>}</div>)}</dl>;

const TONE: Record<string, string> = { active: 'good', approved: 'good', completed: 'good', present: 'good', pending: 'wait', scheduled: 'wait', forming: 'wait', suspended: 'wait', late: 'wait', rejected: 'bad', written_off: 'bad', blacklisted: 'bad', absent: 'bad', reversed: 'bad' };
export function Status({ value, tone }: { value: string; tone?: string }) { const { t } = useI18n(); return <span className={`badge ${tone ?? TONE[value] ?? ''}`}>{t(`st.${value}` as Key)}</span>; }
export function Overdue({ days }: { days: number }) { const { t } = useI18n(); return days > 0 ? <span className="badge bad">{t('days_overdue', { n: days })}</span> : null; }

const RISK: Record<string, string> = { low: 'good', medium: 'wait', high: 'bad', critical: 'bad' };
export function Risk({ value }: { value: string }) { const { t } = useI18n(); return <span className={`badge ${RISK[value]}`}>{t(`risk.${value}` as Key)}</span>; }

export type Column<R> = { head: string; num?: boolean; cell: (r: R) => React.ReactNode };
export function Table<R extends { id?: number | string }>({ rows, columns, href, empty, foot }: { rows: R[]; columns: Column<R>[]; href?: (r: R) => string; empty?: React.ReactNode; foot?: React.ReactNode }) {
  const router = useRouter(), { t } = useI18n();
  if (!rows.length) return <div className="empty">{empty ?? t('nothing_here')}</div>;
  return <div className="scroll"><table><thead><tr>{columns.map((c, i) => <th key={i} className={c.num ? 'num' : ''} scope="col">{c.head}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={r.id ?? i} className={href ? 'go' : ''} onClick={href ? (e) => { if (!(e.target as HTMLElement).closest('a,button,input,select')) router.push(href(r)); } : undefined}>
      {columns.map((c, j) => <td key={j} className={c.num ? 'num' : ''}>{href && j === 0 ? <Link href={href(r)}>{c.cell(r)}</Link> : c.cell(r)}</td>)}</tr>)}</tbody>{foot && <tfoot>{foot}</tfoot>}</table></div>;
}
export function Pager({ page, set }: { page: Page; set: (n: number) => void }) {
  const { t } = useI18n(), last = Math.max(1, Math.ceil(page.total / page.pageSize));
  if (last === 1) return null;
  return <div className="pager"><span className="soft small">{t('page_of', { page: page.page, last, total: page.total })}</span><div className="actions"><button className="btn" disabled={page.page <= 1} onClick={() => set(page.page - 1)}>{t('previous')}</button><button className="btn" disabled={page.page >= last} onClick={() => set(page.page + 1)}>{t('next')}</button></div></div>;
}
/** A searchable, paged list. */
export function ListPage<R extends { id: number }>({ path, columns, href, empty, filters, params, summary }: { path: string; summary?: (d: any) => Parameters<typeof Figures>[0]['items']; columns: Column<R>[]; href?: (r: R) => string; empty?: React.ReactNode; filters?: React.ReactNode; params?: Record<string, unknown> }) {
  const { t } = useI18n(), [text, setText] = useState(''), [q, setQ] = useState(''), [page, setPage] = useState(1), key = JSON.stringify(params);
  useEffect(() => { const h = setTimeout(() => { setQ(text.trim()); setPage(1); }, 300); return () => clearTimeout(h); }, [text]);
  useEffect(() => setPage(1), [key]);
  const data = useApi<Page<R>>(`${path}${qs({ ...params, q, page })}`);
  return <>{summary && data.data && <Figures items={summary(data.data)} />}<div className="filters"><label className="field search"><span>{t('search')}</span><input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={t('search_hint')} /></label>{filters}</div>
    <Sheet flush><Loaded q={data}>{(d) => <><Table rows={d.items} columns={columns} href={href} empty={q ? t('no_match') : empty} /><Pager page={d} set={setPage} /></>}</Loaded></Sheet></>;
}

// ---------------------------------------------------------------- forms
type FieldProps = { label: string; error?: string; hint?: React.ReactNode; wide?: boolean; eg?: Example };
/** Passwords, dates and times get no sample: browsers show their own pattern, or a sample would be unsafe. */
const NO_SAMPLE = ['password', 'date', 'time'];
export function Field({ label, error, hint, wide, children }: FieldProps & { children: (a: { id: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string }) => React.ReactNode }) {
  const id = useId();
  return <div className={`field ${wide ? 'wide' : ''}`}><span><label htmlFor={id}>{label}</label></span>{children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': error || hint ? `${id}-d` : undefined })}<span id={`${id}-d`}>{error ? <span className="err">{error}</span> : hint ? <small>{hint}</small> : null}</span></div>;
}
export const Text = ({ label, error, hint, wide, eg, value, onChange, ...p }: FieldProps & { value: string; onChange: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) => {
  const { lang } = useI18n();
  return <Field {...{ label, error, hint, wide }}>{(a) => <input placeholder={NO_SAMPLE.includes(p.type ?? '') ? undefined : exampleFor(lang, label, eg)} {...p} {...a} value={value} onChange={(e) => onChange(e.target.value)} />}</Field>;
};
/** A text box that suggests common answers but takes any. */
export function Suggest({ options, ...p }: Parameters<typeof Text>[0] & { options: string[] }) { const id = useId(); return <><Text {...p} list={id} autoComplete="off" /><datalist id={id}>{options.map((o) => <option key={o} value={o} />)}</datalist></>; }
export const Area = ({ label, error, hint, eg, value, onChange, required }: FieldProps & { value: string; onChange: (v: string) => void; required?: boolean }) => {
  const { lang } = useI18n();
  return <Field {...{ label, error, hint }} wide>{(a) => <textarea {...a} placeholder={exampleFor(lang, label, eg)} required={required} maxLength={1000} value={value} onChange={(e) => onChange(e.target.value)} />}</Field>;
};
export type Option = readonly [string | number, string];
export const Select = ({ label, error, hint, wide, value, onChange, options, blank, required, disabled }: FieldProps & { value: string | number; onChange: (v: string) => void; options: readonly Option[]; blank?: string; required?: boolean; disabled?: boolean }) =>
  <Field {...{ label, error, hint, wide }}>{(a) => <select {...a} required={required} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)}>{blank !== undefined && <option value="">{blank}</option>}{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}</Field>;
/** Rupees on screen, cents in state; null while the text is not a valid amount. */
export function Money({ value, onChange, ...p }: FieldProps & { value: number | null; onChange: (c: number | null) => void; required?: boolean }) {
  const [text, setText] = useState(fromCents(value));
  useEffect(() => { if (toCents(text) !== value) setText(fromCents(value)); /* eslint-disable-next-line */ }, [value]);
  return <Text {...p} inputMode="decimal" autoComplete="off" value={text} onChange={(v) => { setText(v); onChange(toCents(v)); }} />;
}
export const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) => <label className="check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />{label}</label>;
export const FormError = ({ text }: { text: string }) => (text ? <div className="note bad" role="alert">{text}</div> : null);
export function SearchSelect({ label, value, onPick, path, render, error, hint }: FieldProps & { value: any | null; onPick: (r: any | null) => void; path: (q: string) => string; render: (r: any) => string }) {
  const { t } = useI18n(), [text, setText] = useState(''), [q, setQ] = useState('');
  useEffect(() => { const h = setTimeout(() => setQ(text.trim()), 250); return () => clearTimeout(h); }, [text]);
  const data = useApi<Page>(!value && q.length > 1 ? path(q) : null);
  if (value) return <div className="field wide"><span>{label}</span><div className="actions"><strong>{render(value)}</strong><button type="button" className="btn quiet" onClick={() => { onPick(null); setText(''); }}>{t('change')}</button></div>{error && <span className="err">{error}</span>}</div>;
  return <div className="field wide"><Text label={label} error={error} hint={hint ?? t('type_to_search')} value={text} onChange={setText} type="search" autoComplete="off" />{data.data && <div className="sheet" role="listbox" aria-label={label} style={{ padding: 6 }}>{data.data.items.length ? data.data.items.slice(0, 8).map((r) => <button key={r.id} type="button" role="option" aria-selected={false} className="btn quiet" style={{ display: 'flex', width: '100%', justifyContent: 'flex-start', textAlign: 'start' }} onClick={() => onPick(r)}><Avatar name={r.name ?? r.borrower ?? '?'} />{render(r)}</button>) : <p className="empty">{t('no_match')}</p>}</div>}</div>;
}

export function Dialog({ title, onClose, big, children }: { title: string; onClose: () => void; big?: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), { t } = useI18n(), id = useId();
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);
  return <dialog ref={ref} className={big ? 'big' : ''} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }}><header><h2 id={id}>{title}</h2><button className="btn quiet icon" onClick={onClose} aria-label={t('close')}><X size={20} /></button></header><div className="body">{children}</div></dialog>;
}
/** Asks for confirmation, and for a reason when the action has to be explained in the audit trail. */
export function Confirm({ title, text, action, danger, reason, onRun, onClose }: { title: string; text: React.ReactNode; action: string; danger?: boolean; reason?: string; onRun: (reason: string) => Promise<void>; onClose: () => void }) {
  const { t } = useI18n(), s = useSubmit(), [why, setWhy] = useState('');
  return <Dialog title={title} onClose={onClose}><form style={{ display: 'grid', gap: 16 }} onSubmit={(e) => { e.preventDefault(); s.run(() => onRun(why)); }}><p>{text}</p>{reason && <Area label={reason} value={why} onChange={setWhy} required />}<FormError text={s.error} /><footer><button type="button" className="btn" onClick={onClose}>{t('back')}</button><button className={`btn ${danger ? 'danger' : 'primary'}`} disabled={s.busy}>{action}</button></footer></form></Dialog>;
}

// ---------------------------------------------------------------- charts
type Series = { name: string; color: string };
const nice = (max: number) => { const p = 10 ** Math.floor(Math.log10(max || 1)); const m = max / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p; };
/** Bars or a smooth area line, with gridlines and the exact figures on hover or focus. */
export function Chart({ data, series, format, label, kind = 'bar', height = 230 }: { data: { label: string; values: number[] }[]; series: Series[]; format: (n: number) => string; label: string; kind?: 'bar' | 'area'; height?: number }) {
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(600), [at, setAt] = useState<number | null>(null), gid = useId();
  useEffect(() => { const o = new ResizeObserver(([e]) => setW(Math.max(260, e.contentRect.width))); o.observe(box.current!); return () => o.disconnect(); }, []);
  const max = nice(Math.max(1e-9, ...data.flatMap((d) => d.values))), left = 62, top = 10, bottom = 28, H = height - top - bottom, step = (w - left) / data.length, x = (i: number) => left + step * (i + 0.5), y = (v: number) => top + H * (1 - v / max);
  const every = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor((w - left) / 74)))), bw = Math.min(26, Math.max(2, (step * 0.62) / series.length - 3));
  const curve = (k: number) => data.map((d, i) => { if (!i) return `M${x(0)},${y(d.values[k])}`; const m = (x(i - 1) + x(i)) / 2; return `C${m},${y(data[i - 1].values[k])} ${m},${y(d.values[k])} ${x(i)},${y(d.values[k])}`; }).join('');
  return <figure><div className="chart" ref={box} onPointerLeave={() => setAt(null)} onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(), i = Math.floor((e.clientX - r.left - left) / step); setAt(i >= 0 && i < data.length ? i : null); }}>
    <svg viewBox={`0 0 ${w} ${height}`} height={height} role="img" aria-label={`${label}. ${data.map((d) => `${d.label}: ${d.values.map(format).join(', ')}`).join('; ')}`}>
      {[0, 0.5, 1].map((g) => <g key={g}><line className="grid" x1={left} x2={w} y1={y(max * g)} y2={y(max * g)} /><text x={left - 10} y={y(max * g) + 4} textAnchor="end">{format(max * g)}</text></g>)}
      {at !== null && <rect x={left + step * at} y={top} width={step} height={H} rx={8} fill="var(--sunk)" />}
      {kind === 'bar' ? data.map((d, i) => d.values.map((v, k) => { const bh = v > 0 ? Math.max(3, H * (v / max)) : 0; return <rect key={`${i}-${k}`} x={x(i) - ((bw + 3) * series.length - 3) / 2 + k * (bw + 3)} y={top + H - bh} width={bw} height={bh} rx={Math.min(6, bw / 2)} fill={series[k].color} />; }))
        : series.map((s, k) => <g key={s.name}><defs><linearGradient id={`${gid}${k}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={s.color} stopOpacity="0.24" /><stop offset="1" stopColor={s.color} stopOpacity="0" /></linearGradient></defs><path d={`${curve(k)}L${x(data.length - 1)},${top + H}L${x(0)},${top + H}Z`} fill={`url(#${gid}${k})`} /><path d={curve(k)} fill="none" stroke={s.color} strokeWidth="2.5" strokeLinecap="round" />{at !== null && <circle cx={x(at)} cy={y(data[at].values[k])} r="5" fill={s.color} stroke="var(--paper)" strokeWidth="2.5" />}</g>)}
      {data.map((d, i) => (i % every === 0 ? <text key={i} x={x(i)} y={height - 7} textAnchor="middle">{d.label}</text> : null))}
    </svg>
    {at !== null && <div className="tip" style={{ left: Math.min(w - 80, Math.max(80, x(at))) }}><strong>{data[at].label}</strong>{data[at].values.map((v, k) => <div key={k}><i style={{ background: series[k].color }} />{series[k].name} {format(v)}</div>)}</div>}
  </div>{series.length > 1 && <figcaption className="legend">{series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}</figcaption>}</figure>;
}
export function Avatar({ name, big, photo }: { name: string; big?: boolean; photo?: string | null }) {
  // eslint-disable-next-line @next/next/no-img-element
  if (photo) return <img className={`avatar${big ? ' big' : ''}`} src={photo} alt="" />;
  const parts = name.trim().split(/\s+/), tone = [...name].reduce((a, c) => a + c.codePointAt(0)!, 0) % 5, first = (s?: string) => (s ? [...new Intl.Segmenter().segment(s)][0]?.segment ?? '' : '');
  return <span className={`avatar t${tone}${big ? ' big' : ''}`} aria-hidden>{first(parts[0])}{parts.length > 1 ? first(parts.at(-1)) : ''}</span>;
}
export const Person = ({ name }: { name: string }) => <span className="person"><Avatar name={name} />{name}</span>;
