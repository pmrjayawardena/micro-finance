'use client';
import { ClientForm } from '@/components/people-forms';
import { Head } from '@/components/ui';
import { useI18n } from '@/i18n';
export default function NewClient() { const { t } = useI18n(); return <><Head title={t('client.add')} /><ClientForm /></>; }
