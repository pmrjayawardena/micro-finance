'use client';
import { useParams } from 'next/navigation';
import { CentreForm } from '@/components/people-forms';
import { Head, Loaded, useApi } from '@/components/ui';
import { useI18n } from '@/i18n';
export default function EditCentre() { const { id } = useParams(), { t } = useI18n(); return <Loaded q={useApi(`/centres/${id}`)}>{(c) => <><Head title={t('edit_x', { name: c.name })} /><CentreForm centre={c} /></>}</Loaded>; }
