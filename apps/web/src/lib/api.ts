export type FieldError = { path: string; code: string };
export class ApiError extends Error {
  constructor(public status: number, public code: string, public params: Record<string, string | number> = {}, public fields: FieldError[] = []) { super(code); }
}
export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const form = opts.body instanceof FormData;
  let r: Response;
  try {
    r = await fetch(`/api${path}`, {
      method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
      headers: { 'x-mf-client': 'web', ...(opts.body !== undefined && !form ? { 'content-type': 'application/json' } : {}) },
      body: opts.body === undefined ? undefined : form ? (opts.body as FormData) : JSON.stringify(opts.body),
    });
  } catch { throw new ApiError(0, 'OFFLINE'); }
  const text = await r.text();
  let j: any = null;
  try { j = text ? JSON.parse(text) : null; } catch { /* a proxy error page */ }
  if (!r.ok) {
    if (r.status === 401 && j?.code === 'SIGNED_OUT' && location.pathname !== '/login') location.assign('/login');
    throw new ApiError(r.status, j?.code ?? 'SERVER_ERROR', j?.params, j?.fields);
  }
  return j as T;
}
export const qs = (o: Record<string, unknown>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString(); return s ? `?${s}` : '';
};
export type Page<T = any> = { items: T[]; total: number; page: number; pageSize: number };
