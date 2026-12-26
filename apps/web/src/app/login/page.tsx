'use client';
import { useState } from 'react';
import { LanguageSwitch, Mark } from '@/components/shell';
import { FormError, Text, useSubmit } from '@/components/ui';
import { useI18n } from '@/i18n';
import type { Lang } from '@/i18n/messages';
import { api, ApiError } from '@/lib/api';

export default function Login() {
  const { t, setLang } = useI18n(), s = useSubmit(), [email, setEmail] = useState(''), [password, setPassword] = useState(''), [picked, setPicked] = useState<Lang>(), [ask, setAsk] = useState(false), [code, setCode] = useState('');
  return <div className="sign">
    <aside><div className="brand"><Mark />{t('app')}</div><div><h1>{t('login.headline')}</h1><p>{t('login.sub')}</p></div><ol aria-hidden>{Array.from({ length: 52 }, (_, i) => <li key={i} className={i < 31 ? 'on' : ''} />)}</ol></aside>
    <section><form onSubmit={(e) => { e.preventDefault(); s.run(async () => { const r = await api('/auth/login', { body: { email, password, language: picked, ...(ask ? { code } : {}) } }).catch((e) => { if (e instanceof ApiError && e.code === 'CODE_REQUIRED' && !ask) { setAsk(true); return null; } throw e; }); if (!r) return; setLang(r.language); location.assign(r.mustChangePassword ? '/settings' : '/'); }); }}>
      <LanguageSwitch onPick={setPicked} /><h2>{t('login.title')}</h2>
      <Text label={t('f.email')} type="email" autoComplete="username" required value={email} onChange={setEmail} /><Text label={t('f.password')} type="password" autoComplete="current-password" required value={password} onChange={setPassword} />
      {ask && <Text label={t('two.code')} hint={t('two.login')} inputMode="text" autoComplete="one-time-code" required autoFocus value={code} onChange={setCode} />}
      <FormError text={s.error} /><button className="btn primary" disabled={s.busy}>{t(s.busy ? 'login.busy' : 'login.action')}</button><p className="soft small">{t('login.help')}</p>
    </form></section></div>;
}
