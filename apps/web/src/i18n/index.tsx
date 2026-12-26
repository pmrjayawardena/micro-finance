'use client';
import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { ApiError } from '@/lib/api';
import { type Format, makeFormat, plain } from '@/lib/format';
import { type Key, type Lang, LANGS, messages } from './messages';

export type T = (key: Key, vars?: Record<string, string | number>) => string;
type Ctx = { lang: Lang; setLang: (l: Lang) => void; t: T; f: Format; has: (k: string) => k is Key; errorText: (e: unknown) => string; fieldText: (code: string) => string };
const Context = createContext<Ctx>(null!);

export function translate(lang: Lang, key: Key, vars?: Record<string, string | number>) {
  const text = messages[key]?.[LANGS.indexOf(lang)] ?? key;
  return vars ? text.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? '')) : text;
}
export function LanguageProvider({ initial, children }: { initial: Lang; children: React.ReactNode }) {
  const [lang, set] = useState<Lang>(initial);
  const setLang = useCallback((l: Lang) => { document.cookie = `lang=${l};path=/;max-age=31536000;samesite=lax`; document.documentElement.lang = l; set(l); }, []);
  const value = useMemo<Ctx>(() => {
    const t: T = (k, v) => translate(lang, k, v), has = (k: string): k is Key => k in messages;
    const fieldText = (code: string) => (has(`err.${code}`) ? t(`err.${code}` as Key) : t('err.INVALID'));
    const errorText = (e: unknown) => {
      if (!(e instanceof ApiError)) return t('err.SERVER_ERROR');
      if (e.code === 'VALIDATION' && e.fields.length) return t('err.VALIDATION');
      const vars = Object.fromEntries(Object.entries(e.params).map(([k, v]) => [k, ['min', 'max'].includes(k) ? plain(Number(v)) : k === 'date' ? makeFormat(lang).date(String(v)) : v]));
      return has(`err.${e.code}`) ? t(`err.${e.code}` as Key, vars) : t('err.SERVER_ERROR');
    };
    return { lang, setLang, t, f: makeFormat(lang), has, errorText, fieldText };
  }, [lang, setLang]);
  return <Context value={value}>{children}</Context>;
}
export const useI18n = () => useContext(Context);
