'use client';
import { CentreForm } from '@/components/people-forms';
import { Head } from '@/components/ui';
import { useI18n } from '@/i18n';
export default function NewCentre() { const { t } = useI18n(); return <><Head title={t('centre.add')} /><CentreForm /></>; }
