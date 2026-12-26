import type { Lang } from '@/i18n/messages';
const LOCALE: Record<Lang, string> = { en: 'en-GB', si: 'si-LK', ta: 'ta-LK' };
const RS: Record<Lang, string> = { en: 'Rs', si: 'රු.', ta: 'ரூ.' };

/** Cents to text. Cents are shown only when there are any. */
export const plain = (c: number) => { const v = c / 100, whole = c % 100 === 0; return v.toLocaleString('en-LK', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }); };
// Chrome ships no Sinhala date data, so Sinhala month names are supplied here.
const SI_SHORT = ['ජන', 'පෙබ', 'මාර්තු', 'අප්‍රේල්', 'මැයි', 'ජූනි', 'ජූලි', 'අගෝ', 'සැප්', 'ඔක්', 'නොවැ', 'දෙසැ'];
const SI_LONG = ['ජනවාරි', 'පෙබරවාරි', 'මාර්තු', 'අප්‍රේල්', 'මැයි', 'ජූනි', 'ජූලි', 'අගෝස්තු', 'සැප්තැම්බර්', 'ඔක්තෝබර්', 'නොවැම්බර්', 'දෙසැම්බර්'];
const si = (s: string) => { const [y, m, d] = s.split('-').map(Number); return { y, d, short: SI_SHORT[m - 1], long: SI_LONG[m - 1] }; };

export const makeFormat = (lang: Lang) => ({
  money: (c: number) => `${RS[lang]}\u00a0${plain(c)}`,
  /** Always two decimals, so columns line up. */
  exact: (c: number) => (c / 100).toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  /** For chart axes: 1.2M, 450K. */
  compact: (c: number) => { const v = c / 100; return Math.abs(v) >= 1e6 ? `${+(v / 1e6).toFixed(2)}M` : Math.abs(v) >= 1e4 ? `${+(v / 1e3).toFixed(1)}K` : Math.round(v).toLocaleString('en-LK'); },
  /** Shortened for headline figures: 1.25M. */
  short: (c: number) => { const v = c / 100; return `${RS[lang]}\u00a0${Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : Math.round(v).toLocaleString('en-LK')}`; },
  date: (s?: string | null) => (s ? (lang === 'si' ? `${si(s.slice(0, 10)).y} ${si(s.slice(0, 10)).short} ${si(s.slice(0, 10)).d}` : new Intl.DateTimeFormat(LOCALE[lang], { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${s.slice(0, 10)}T00:00:00Z`))) : '–'),
  dayMonth: (s: string) => lang === 'si' ? `${si(s).short} ${si(s).d}` : new Intl.DateTimeFormat(LOCALE[lang], { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${s}T00:00:00Z`)),
  month: (s: string, long = false) => lang === 'si' ? (long ? `${si(`${s}-01`).y} ${si(`${s}-01`).long}` : si(`${s}-01`).short) : new Intl.DateTimeFormat(LOCALE[lang], { month: long ? 'long' : 'short', ...(long ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(new Date(`${s.slice(0, 7)}-01T00:00:00Z`)),
  dateTime: (s?: string | null): string => {
    if (!s) return '–';
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(s)), time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Colombo', hour: '2-digit', minute: '2-digit' }).format(new Date(s));
    return `${makeFormat(lang).date(day)}, ${time}`;
  },
  pct: (n: number | null | undefined, d = 1) => (n === null || n === undefined ? '–' : `${n.toFixed(d)}%`),
  rate: (bps: number) => `${+(bps / 100).toFixed(2)}%`,
});
export type Format = ReturnType<typeof makeFormat>;

export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Colombo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const utc = (s: string) => new Date(`${s}T00:00:00Z`);
export const addDays = (s: string, n: number) => { const d = utc(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const addMonths = (s: string, n: number) => { const [y, m, d] = s.split('-').map(Number); const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate(); return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10); };
/** When the next installment falls, one step after a day. Daily loans skip the days nobody collects. */
export const nextDue = (d: string, freq: string, dailyDays = 6): string => { if (freq === 'monthly') return addMonths(d, 1); if (freq !== 'daily') return addDays(d, freq === 'weekly' ? 7 : 14); let x = addDays(d, 1); for (let w = utc(x).getUTCDay(); (w === 0 && dailyDays < 7) || (w === 6 && dailyDays < 6); w = utc(x).getUTCDay()) x = addDays(x, 1); return x; };
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
export const nextWeekday = (day: string, from = today()) => { let d = from; for (let i = 0; i < 7; i++) { if (DAYS[utc(d).getUTCDay()] === day) return d; d = addDays(d, 1); } return from; };
export const toCents = (s: string): number | null => { const v = s.replace(/[,\s]/g, ''); return /^\d+(\.\d{1,2})?$/.test(v) ? Math.round(Number(v) * 100) : null; };
export const fromCents = (c?: number | null) => (c === null || c === undefined ? '' : String(c / 100));

/** Reads birth date and gender from a Sri Lankan NIC so staff need not type them. */
export function readNic(input: string): { birthDate: string; gender: 'male' | 'female' } | null {
  const s = input.toUpperCase().replace(/[\s-]/g, '');
  const m = /^(\d{2})(\d{3})\d{4}[VX]$/.exec(s) ?? /^((?:19|20)\d{2})(\d{3})\d{5}$/.exec(s);
  if (!m) return null;
  const year = m[1].length === 2 ? 1900 + +m[1] : +m[1]; let day = +m[2]; const gender = day > 500 ? 'female' : 'male'; if (day > 500) day -= 500;
  if (day < 1 || day > 366) return null;
  const md = new Date(Date.UTC(2000, 0, day)).toISOString().slice(5, 10);
  return { gender, birthDate: `${year}-${md === '02-29' && new Date(Date.UTC(year, 1, 29)).getUTCMonth() !== 1 ? '02-28' : md}` };
}
/** Cells starting with = + - @ would run as formulas in Excel, so they are quoted. */
export function downloadCsv(name: string, head: string[], rows: (string | number | null | undefined)[][]) {
  const cell = (v: string | number | null | undefined) => { let s = String(v ?? ''); if (typeof v === 'string' && /^[=+\-@\t]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const url = URL.createObjectURL(new Blob(['\ufeff' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = `${name}.csv`; a.click(); URL.revokeObjectURL(url);
}
