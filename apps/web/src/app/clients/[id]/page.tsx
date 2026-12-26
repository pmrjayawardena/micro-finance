'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Documents } from '@/components/documents';
import { LoanList } from '@/components/loan-list';
import { LANG_NAMES, useCan } from '@/components/shell';
import { Facts, Head, Loaded, Sheet, Status, useApi } from '@/components/ui';
import { useI18n } from '@/i18n';
import type { Key, Lang } from '@/i18n/messages';
import { api } from '@/lib/api';

export default function Client() {
  const { id } = useParams(), { t, f } = useI18n(), can = useCan();
  const download = async (c: any) => { const url = URL.createObjectURL(new Blob([JSON.stringify(await api(`/clients/${id}/data`), null, 2)], { type: 'application/json' })), a = document.createElement('a'); a.href = url; a.download = `${c.code}.json`; a.click(); URL.revokeObjectURL(url); };
  return <Loaded q={useApi(`/clients/${id}`)}>{(c) => <><Head photo={c.photoId && `/api/documents/${c.photoId}`} face={`${c.firstName} ${c.lastName}`} title={`${c.firstName} ${c.lastName}`} sub={<>{c.code} <Status value={c.status} /></>}>{can('loans.approve') && <button className="btn" onClick={() => download(c)}>{t('client.data')}</button>}{can('clients.write') && <Link className="btn" href={`/clients/${id}/edit`}>{t('edit')}</Link>}{can('loans.create') && c.status === 'active' && <Link className="btn primary" href={`/loans/new?client=${id}`}>{t('loan.new')}</Link>}</Head>
    <Sheet title={t('details')}><Facts items={[[t('f.nic'), c.nic], [t('f.phone'), <a key="p" href={`tel:${c.phone}`}>{c.phone}</a>], [t('f.birth_date'), f.date(c.birthDate)], [t('f.gender'), t(`gender.${c.gender}` as Key)], [t('f.address'), c.address], [t('f.town'), c.city], [t('f.district'), c.district && t(`district.${c.district}` as Key)], [t('f.occupation'), c.occupation], [t('f.monthly_income'), c.monthlyIncome !== null && f.money(c.monthlyIncome)], [t('f.email'), c.email], [t('nav.messages'), c.smsOptIn ? t('yes') : t('no')], [t('client.privacy'), c.privacyNoticeOn ? f.date(c.privacyNoticeOn) : t('no')], [t('client.language'), LANG_NAMES[c.language as Lang]], [t('f.branch'), c.branchName], [t('f.centre'), c.centreId && <Link key="c" href={`/centres/${c.centreId}`}>{c.centreName}</Link>], [t('f.group'), c.groupId && <Link key="g" href={`/groups/${c.groupId}`}>{c.groupName}</Link>]]} /></Sheet><LoanList loans={c.loans} /><Documents owner="client" id={c.id} /></>}</Loaded>;
}
