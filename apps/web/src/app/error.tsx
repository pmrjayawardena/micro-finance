'use client';
import { useI18n } from '@/i18n';
/** Shown if a page itself fails, so staff see a way forward instead of a blank screen. */
export default function PageError({ reset }: { error: Error; reset: () => void }) { const { t } = useI18n(); return <div className="note bad" role="alert"><p>{t('err.SERVER_ERROR')}</p><button className="btn" onClick={reset}>{t('retry')}</button></div>; }
