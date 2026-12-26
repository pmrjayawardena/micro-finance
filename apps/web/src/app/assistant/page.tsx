'use client';
import { useState } from 'react';
import { Area, FormError, Head, Sheet, useSubmit } from '@/components/ui';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
type M = { role: 'user' | 'assistant'; content: string };
export default function Assistant() {
  const { t } = useI18n(), s = useSubmit(), [list, setList] = useState<M[]>([]), [text, setText] = useState('');
  const send = () => s.run(async () => { const next: M[] = [...list, { role: 'user', content: text }]; const r = await api('/assistant', { body: { messages: next.slice(-9) } }); setList([...next, { role: 'assistant', content: r.reply || '–' }]); setText(''); });
  return <><Head title={t('nav.assistant')} sub={t('ai.sub')} /><Sheet><div className="chat" aria-live="polite">{list.map((m, i) => <p key={i} className={m.role === 'user' ? 'mine' : ''}>{m.content}</p>)}</div><form style={{ marginTop: 16, display: 'grid', gap: 12 }} onSubmit={(e) => { e.preventDefault(); if (text.trim()) send(); }}><Area label={t('ai.ask')} value={text} onChange={setText} required /><FormError text={s.error} /><div><button className="btn primary" disabled={s.busy}>{t(s.busy ? 'loading' : 'ai.send')}</button></div></form></Sheet></>;
}
