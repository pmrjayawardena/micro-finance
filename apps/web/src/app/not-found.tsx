'use client';
import Link from 'next/link';
import { useI18n } from '@/i18n';
export default function NotFound() { const { t } = useI18n(); return <p className="empty">{t('err.NOT_FOUND')}<br /><Link className="btn" href="/">{t('nav.dashboard')}</Link></p>; }
