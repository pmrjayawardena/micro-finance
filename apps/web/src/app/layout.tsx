import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import { LanguageProvider } from '@/i18n';
import { type Lang, LANGS } from '@/i18n/messages';
import { Shell } from '@/components/shell';
import './globals.css';

export const metadata: Metadata = { title: 'Microfinance', icons: { icon: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"%3E%3Crect width="24" height="24" rx="7" fill="%230a7d5f"/%3E%3Cpath d="M6 6h5v5H6zM13 6h5v5h-5zM6 13h5v5H6z" fill="%23ffc44d"/%3E%3C/svg%3E' } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default async function Layout({ children }: { children: React.ReactNode }) {
  const jar = await cookies(), saved = jar.get('lang')?.value as Lang, lang = LANGS.includes(saved) ? saved : 'en', theme = jar.get('theme')?.value === 'dark' ? 'dark' : 'light';
  return <html lang={lang} data-theme={theme}><body><LanguageProvider initial={lang}><Shell>{children}</Shell></LanguageProvider></body></html>;
}
