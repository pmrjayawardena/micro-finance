'use client';
import { useParams } from 'next/navigation';
import { ClientForm } from '@/components/people-forms';
import { Head, Loaded, useApi } from '@/components/ui';
import { useI18n } from '@/i18n';
export default function EditClient() { const { id } = useParams(), { t } = useI18n(); return <Loaded q={useApi(`/clients/${id}`)}>{(c) => <><Head title={t('edit_x', { name: `${c.firstName} ${c.lastName}` })} /><ClientForm client={c} /></>}</Loaded>; }
