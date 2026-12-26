'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useCan } from '@/components/shell';
import { Confirm, Head, Loaded, Sheet, Status, Table, useApi, useToast } from '@/components/ui';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
export default function WriteOffs() {
  const { t, f } = useI18n(), can = useCan(), qc = useQueryClient(), toast = useToast(), [m, setM] = useState<any>(null), close = () => setM(null);
  const run = async (reason: string) => { await api(`/write-offs/${m.w.id}/${m.act}`, { body: m.act === 'reject' ? { reason } : { note: '' } }); await qc.invalidateQueries(); close(); toast(t('saved')); };
  return <><Head title={t('nav.write_offs')} sub={t('wo.sub')} /><Sheet flush><Loaded q={useApi<any[]>('/write-offs')}>{(list) => <Table<any> rows={list} href={(w) => `/loans/${w.loanId}`} empty={t('wo.empty')} columns={[{ head: t('f.loan_no'), cell: (w) => w.loanNumber }, { head: t('f.borrower'), cell: (w) => w.borrower }, { head: t('reason'), cell: (w) => w.reason }, { head: t('wo.by'), cell: (w) => <>{w.requestedByName}<br /><span className="soft small">{f.date(w.requestedOn)}</span></> }, { head: t('f.amount'), num: true, cell: (w) => f.money(w.amount) }, { head: t('f.status'), cell: (w) => <Status value={w.status} tone={w.status === 'approved' ? 'bad' : undefined} /> }, ...(can('writeoffs.approve') ? [{ head: '', num: true, cell: (w: any) => (w.status === 'pending' ? (w.isMine ? <span className="soft small">{t('wo.mine')}</span> : <span className="actions" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}><button className="btn" onClick={() => setM({ w, act: 'reject' })}>{t('loan.reject')}</button><button className="btn danger" onClick={() => setM({ w, act: 'approve' })}>{t('wo.approve')}</button></span>) : null) }] : [])]} />}</Loaded></Sheet>
    {m && <Confirm title={t(m.act === 'approve' ? 'wo.approve' : 'loan.reject')} text={t(m.act === 'approve' ? 'wo.approve_text' : 'wo.reject_text', { amount: f.money(m.w.amount), name: m.w.borrower })} reason={m.act === 'reject' ? t('reason') : undefined} danger action={t(m.act === 'approve' ? 'wo.approve' : 'loan.reject')} onClose={close} onRun={run} />}</>;
}
