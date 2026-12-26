/** Calendar-date helpers. Dates are 'YYYY-MM-DD' strings so no time zone can shift them. */
export const BUSINESS_TIME_ZONE = 'Asia/Colombo';
export const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && toUtc(s).toISOString().slice(0, 10) === s;
const toUtc = (s: string) => { const d = new Date(`${s}T00:00:00Z`); return isNaN(+d) ? new Date(0) : d; };
const fmt = (d: Date) => d.toISOString().slice(0, 10);

export function today(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
export function addDays(s: string, n: number): string {
  const d = toUtc(s); d.setUTCDate(d.getUTCDate() + n); return fmt(d);
}
/** Adds months and clamps to month end: 31 Jan + 1 month = 28/29 Feb. */
export function addMonths(s: string, n: number): string {
  const [y, m, d] = s.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return fmt(new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))));
}
export const daysBetween = (a: string, b: string) => Math.round((+toUtc(b) - +toUtc(a)) / 86_400_000);
export const monthStart = (s: string) => `${s.slice(0, 7)}-01`;
export const monthEnd = (s: string) => addDays(addMonths(monthStart(s), 1), -1);
export const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;
export const weekday = (s: string) => WEEKDAYS[toUtc(s).getUTCDay()];
