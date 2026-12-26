'use client';
import { useState } from 'react';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { Dialog, FormError, Loaded, Text, useApi, useSubmit } from './ui';

/** Tick one person or many and add them together. */
export function AddMember({ path, post, room = 200, onClose, onDone }: { path: string; post: string; room?: number; onClose: () => void; onDone: () => Promise<void> }) {
  const { t } = useI18n(), s = useSubmit(), q = useApi(path), [ids, setIds] = useState<number[]>([]), [find, setFind] = useState('');
  return <Dialog title={t('member.add')} onClose={onClose}><form style={{ display: 'grid', gap: 16 }} onSubmit={(e) => { e.preventDefault(); s.run(async () => { await api(post, { body: { clientIds: ids } }); await onDone(); }); }}><Loaded q={q}>{(d) => { const shown = d.items.filter((c: any) => `${c.name} ${c.code}`.toLowerCase().includes(find.trim().toLowerCase())); return d.items.length ? <>
    {d.items.length > 8 && <Text label={t('search')} type="search" value={find} onChange={setFind} />}<div className="picklist">{shown.map((c: any) => <label className="check" key={c.id}><input type="checkbox" checked={ids.includes(c.id)} disabled={!ids.includes(c.id) && ids.length >= room} onChange={(e) => setIds(e.target.checked ? [...ids, c.id] : ids.filter((x) => x !== c.id))} />{c.name} <span className="soft small">{c.code}</span></label>)}{!shown.length && <p className="soft">{t('no_match')}</p>}</div></> : <p className="soft">{t('group.no_people')}</p>; }}</Loaded><FormError text={s.error} /><footer><button className="btn primary" disabled={s.busy || !ids.length}>{ids.length > 1 ? t('member.add_n', { n: ids.length }) : t('member.add')}</button></footer></form></Dialog>;
}
