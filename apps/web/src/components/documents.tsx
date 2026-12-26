'use client';
import { useQueryClient } from '@tanstack/react-query';
import { FileText, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useI18n } from '@/i18n';
import type { Key } from '@/i18n/messages';
import { api, qs } from '@/lib/api';
import { opts } from './people-forms';
import { useCan } from './shell';
import { Confirm, Dialog, Field, FormError, Loaded, Select, Sheet, useApi, useSubmit, useToast } from './ui';

const KINDS = { client: ['nic_front', 'nic_back', 'photo', 'address_proof', 'income_proof', 'other'], loan: ['agreement', 'guarantee', 'income_proof', 'other'], meeting: ['photo', 'other'] };
/** Phone photos are often far larger than needed, so they are shrunk before they are sent. */
async function shrink(file: File): Promise<Blob> {
  if (!/^image\/(jpeg|png)$/.test(file.type) || file.size < 900_000) return file;
  try {
    const img = await createImageBitmap(file, { imageOrientation: 'from-image' }), k = Math.min(1, 2000 / Math.max(img.width, img.height)), c = document.createElement('canvas');
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((ok) => c.toBlob((b) => ok(b ?? file), 'image/jpeg', 0.85));
  } catch { return file; }
}
export function Documents({ owner, id }: { owner: 'client' | 'loan' | 'meeting'; id: number }) {
  const { t, f } = useI18n(), can = useCan(), qc = useQueryClient(), [add, setAdd] = useState(false), [gone, setGone] = useState<any>(null), key = `${owner}Id`;
  return <Sheet title={t('doc.title')} actions={(can('clients.write') || can('loans.create') || can('loans.disburse') || (owner === 'meeting' && can('meetings.write'))) && <button className="btn" onClick={() => setAdd(true)}>{t('doc.add')}</button>}><Loaded q={useApi<any[]>(`/documents${qs({ [key]: id })}`)}>{(list) => list.length ? <ul className="docs">{list.map((d) => <li key={d.id}><a href={`/api/documents/${d.id}`} target="_blank" rel="noreferrer"><FileText size={20} strokeWidth={1.8} aria-hidden /><span><strong>{owner === 'meeting' && d.kind === 'photo' ? t('photo') : t(`doc.${d.kind}` as Key)}</strong><small>{d.name}, {f.date(d.createdAt)}</small></span></a>{can('loans.approve') && <button className="btn quiet icon" aria-label={`${t('doc.delete')}: ${d.name}`} onClick={() => setGone(d)}><Trash2 size={17} /></button>}</li>)}</ul> : <p className="soft">{t('doc.none')}</p>}</Loaded>
    {add && <Upload owner={owner} id={id} onClose={() => setAdd(false)} />}{gone && <Confirm title={t('doc.delete')} text={t('doc.delete_text', { name: gone.name })} danger action={t('doc.delete')} onClose={() => setGone(null)} onRun={async () => { await api(`/documents/${gone.id}`, { method: 'DELETE' }); await qc.invalidateQueries(); setGone(null); }} />}</Sheet>;
}
function Upload({ owner, id, onClose }: { owner: 'client' | 'loan' | 'meeting'; id: number; onClose: () => void }) {
  const { t } = useI18n(), s = useSubmit(), qc = useQueryClient(), toast = useToast(), [kind, setKind] = useState(KINDS[owner][0]), [file, setFile] = useState<File | null>(null);
  return <Dialog title={t('doc.add')} onClose={onClose}><form style={{ display: 'grid', gap: 16 }} onSubmit={(e) => { e.preventDefault(); s.run(async () => { const body = new FormData(); body.append('file', await shrink(file!), file!.name); await api(`/documents${qs({ [`${owner}Id`]: id, kind })}`, { body }); await qc.invalidateQueries(); toast(t('saved')); onClose(); }); }}><Select label={t('doc.kind')} value={kind} onChange={setKind} options={owner === 'meeting' ? [['photo', t('photo')], ['other', t('doc.other')]] : opts(t, 'doc', KINDS[owner])} /><Field label={t('doc.file')}>{(a) => <input {...a} type="file" required accept="image/jpeg,image/png,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />}</Field><FormError text={s.error} /><footer><button className="btn primary" disabled={s.busy || !file}>{t('doc.add')}</button></footer></form></Dialog>;
}
