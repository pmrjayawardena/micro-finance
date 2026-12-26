'use client';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { Building2, Calculator, CalendarDays, ChartColumn, Check, ChevronDown, Coins, FileSpreadsheet, FileX2, HandCoins, type Home, Landmark, Languages, Layers, LayoutGrid, LogOut, MapPin, Menu, MessageCircle, MessageSquareText, MessageSquareWarning, Moon, Search, Settings, ShieldCheck, Sun, UserCog, Users, UsersRound, Wallet } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useI18n } from '@/i18n';
import { type Key, type Lang, LANGS } from '@/i18n/messages';
import { api, ApiError, type Page, qs } from '@/lib/api';
import { Avatar, Status, ToastProvider, useApi } from './ui';

export type Me = { id: number; email: string; firstName: string; lastName: string; role: string; branchId: number | null; branchName: string | null; language: Lang; phone: string | null; address: string | null; mustChangePassword: boolean; permissions: string[]; assistantEnabled: boolean };
const MeContext = createContext<Me>(null!);
export const useMe = () => useContext(MeContext);
export const useCan = () => { const me = useMe(); return (...p: string[]) => p.some((x) => me.permissions.includes(x)); };

type Item = { href: string; key: Key; icon: typeof Home; need?: string[]; when?: (m: Me) => boolean };
const NAV: { title?: Key; items: Item[] }[] = [
  { items: [{ href: '/', key: 'nav.dashboard', icon: LayoutGrid }] },
  { title: 'nav.people', items: [{ href: '/clients', key: 'nav.clients', icon: Users }, { href: '/groups', key: 'nav.groups', icon: UsersRound }, { href: '/centres', key: 'nav.centres', icon: MapPin }, { href: '/meetings', key: 'nav.meetings', icon: CalendarDays }, { href: '/complaints', key: 'nav.complaints', icon: MessageSquareWarning }] },
  { title: 'nav.lending', items: [{ href: '/loans', key: 'nav.loans', icon: Wallet }, { href: '/collections', key: 'nav.collections', icon: HandCoins, need: ['repayments.create'] }, { href: '/cash', key: 'nav.cash', icon: Coins, need: ['cash.count'] }, { href: '/write-offs', key: 'nav.write_offs', icon: FileX2, need: ['writeoffs.request', 'writeoffs.approve'] }, { href: '/products', key: 'nav.products', icon: Layers }, { href: '/calculator', key: 'nav.calculator', icon: Calculator }] },
  { title: 'nav.insight', items: [{ href: '/reports', key: 'nav.reports', icon: ChartColumn, need: ['reports.read'] }, { href: '/accounting', key: 'nav.accounting', icon: Landmark, need: ['accounting.read'] }, { href: '/messages', key: 'nav.messages', icon: MessageSquareText, need: ['messages.read'] }, { href: '/assistant', key: 'nav.assistant', icon: MessageCircle, when: (m) => m.assistantEnabled }] },
  { title: 'nav.manage', items: [{ href: '/branches', key: 'nav.branches', icon: Building2, need: ['branches.write'] }, { href: '/staff', key: 'nav.staff', icon: UserCog, need: ['users.read'] }, { href: '/imports', key: 'nav.imports', icon: FileSpreadsheet, need: ['imports.run'] }, { href: '/audit', key: 'nav.audit', icon: ShieldCheck, need: ['audit.read'] }, { href: '/settings', key: 'nav.settings', icon: Settings }] },
];

export const LANG_NAMES: Record<Lang, string> = { en: 'English', si: 'සිංහල', ta: 'தமிழ்' };
export function LanguageSwitch({ save, onPick }: { save?: boolean; onPick?: (l: Lang) => void }) {
  const { lang, setLang, t } = useI18n();
  return <div className="langs" role="group" aria-label={t('language')}>{LANGS.map((l) => <button key={l} type="button" lang={l} aria-pressed={lang === l} onClick={() => { setLang(l); onPick?.(l); if (save) api('/auth/language', { method: 'PUT', body: { language: l } }).catch(() => {}); }}>{LANG_NAMES[l]}</button>)}</div>;
}
/** A menu that closes when a choice is made, on Escape, or on a click elsewhere. */
function Drop({ label, face, children }: { label: string; face: React.ReactNode; children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => { const shut = (e: Event) => { const d = ref.current; if (!d?.open) return; if (e instanceof KeyboardEvent ? e.key === 'Escape' : !d.contains(e.target as Node)) d.open = false; }; addEventListener('pointerdown', shut); addEventListener('keydown', shut); return () => { removeEventListener('pointerdown', shut); removeEventListener('keydown', shut); }; }, []);
  return <details className="drop" ref={ref}><summary aria-label={label} title={label}>{face}</summary><div className="pop" onClick={(e) => { if ((e.target as HTMLElement).closest('a,button')) ref.current!.open = false; }}>{children}</div></details>;
}
function LanguageMenu() {
  const { lang, setLang, t } = useI18n();
  return <Drop label={t('language')} face={<span className="chip"><Languages size={17} aria-hidden />{LANG_NAMES[lang]}<ChevronDown size={15} aria-hidden /></span>}>{LANGS.map((l) => <button key={l} lang={l} aria-pressed={lang === l} onClick={() => { setLang(l); api('/auth/language', { method: 'PUT', body: { language: l } }).catch(() => {}); }}>{LANG_NAMES[l]}{lang === l && <Check size={16} className="end" aria-hidden />}</button>)}</Drop>;
}
function UserMenu({ me, signOut }: { me: Me; signOut: () => void }) {
  const { t } = useI18n(), [dark, set] = useState(false), name = `${me.firstName} ${me.lastName}`;
  useEffect(() => set(document.documentElement.dataset.theme === 'dark'), []);
  const flip = () => { const v = dark ? 'light' : 'dark'; document.documentElement.dataset.theme = v; document.cookie = `theme=${v};path=/;max-age=31536000;samesite=lax`; set(!dark); };
  return <Drop label={name} face={<span className="chip me"><Avatar name={name} /><span><b>{name}</b><small>{t(`role.${me.role}` as Key)}</small></span></span>}>
    <p className="small soft">{me.email}{me.branchName && <><br />{me.branchName}</>}</p><hr /><Link href="/settings"><Settings size={17} aria-hidden />{t('nav.settings')}</Link><button onClick={flip}>{dark ? <Sun size={17} aria-hidden /> : <Moon size={17} aria-hidden />}{t(dark ? 'light_mode' : 'dark_mode')}</button><hr /><button onClick={signOut}><LogOut size={17} aria-hidden />{t('sign_out')}</button></Drop>;
}
/** Finds clients and loans from any page. */
function Find() {
  const { t, f } = useI18n(), [text, setText] = useState(''), [q, setQ] = useState(''), box = useRef<HTMLDivElement>(null), path = usePathname();
  useEffect(() => { const h = setTimeout(() => setQ(text.trim()), 220); return () => clearTimeout(h); }, [text]);
  useEffect(() => setText(''), [path]);
  const on = text.trim().length > 1 && q.length > 1, clients = useApi<Page>(on ? `/clients${qs({ q, pageSize: 5 })}` : null), loans = useApi<Page>(on ? `/loans${qs({ q, pageSize: 5 })}` : null), c = clients.data?.items ?? [], l = loans.data?.items ?? [];
  return <div className="find" ref={box} onKeyDown={(e) => { if (e.key === 'Escape') setText(''); }}><Search size={17} aria-hidden /><input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={t('find')} aria-label={t('find')} />
    {on && clients.data && loans.data && <div className="pop">{c.map((x) => <Link key={`c${x.id}`} href={`/clients/${x.id}`}><Avatar name={x.name} /><span>{x.name}<br /><span className="small soft">{x.nic}</span></span></Link>)}{c.length > 0 && l.length > 0 && <hr />}{l.map((x) => <Link key={`l${x.id}`} href={`/loans/${x.id}`}><Avatar name={x.borrower} /><span>{x.number}<br /><span className="small soft">{x.borrower}, {f.money(x.principal)}</span></span><span className="end"><Status value={x.status} /></span></Link>)}{!c.length && !l.length && <p className="soft">{t('no_match')}</p>}</div>}</div>;
}

export function Shell({ children }: { children: React.ReactNode }) {
  const [client] = useState(() => {
    const c: QueryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 5_000, retry: (n, e) => n < 2 && (!(e instanceof ApiError) || e.status === 0 || e.status >= 502) } } });
    return c;
  });
  const path = usePathname();
  return <QueryClientProvider client={client}><ToastProvider>{path === '/login' ? children : <SignedIn>{children}</SignedIn>}</ToastProvider></QueryClientProvider>;
}

function SignedIn({ children }: { children: React.ReactNode }) {
  const me = useApi<Me>('/auth/me'), { t, errorText } = useI18n(), path = usePathname(), router = useRouter(), qc = useQueryClient(), [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  const force = me.data?.mustChangePassword;
  useEffect(() => { if (force && path !== '/settings') router.replace('/settings'); }, [force, path, router]);
  if (!me.data) return <p className="empty" role="status">{me.error && me.error.status !== 401 ? <>{errorText(me.error)} <button className="btn" onClick={() => me.refetch()}>{t('retry')}</button></> : t('loading')}</p>;
  const m = me.data, allowed = (n: Item) => (!n.need || n.need.some((p) => m.permissions.includes(p))) && (!n.when || n.when(m)), here = (href: string) => (href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`));
  const signOut = async () => { await api('/auth/logout', { method: 'POST' }).catch(() => {}); qc.clear(); location.assign('/login'); };
  const quick = NAV.flatMap((g) => g.items).filter((n) => ['/', '/clients', '/meetings', '/collections'].includes(n.href) && allowed(n));
  return <MeContext value={m}>
    <a className="skip" href="#main">{t('skip')}</a>
    <div className="shell">
      <nav className={`nav ${open ? 'open' : ''}`} aria-label={t('menu')} id="nav">
        <Link href="/" className="brand"><Mark />{t('app')}</Link>
        {!force && NAV.map((g, i) => { const items = g.items.filter(allowed); return items.length ? <div key={i}>{g.title && <h2>{t(g.title)}</h2>}<ul>{items.map(({ href, key, icon: Icon }) => <li key={href}><Link href={href} aria-current={here(href) ? 'page' : undefined}><Icon size={18} strokeWidth={1.9} aria-hidden />{t(key)}</Link></li>)}</ul></div> : null; })}
      </nav>
      {open && <button className="scrim" aria-label={t('close')} onClick={() => setOpen(false)} />}
      <div>
        <div className="top"><div className="grow">{!force && <Find />}</div><LanguageMenu /><UserMenu me={m} signOut={signOut} /></div>
        <main id="main">{children}</main>
      </div>
      {!force && <nav className="tabbar" aria-label={t('menu')}>{quick.map(({ href, key, icon: Icon }) => <Link key={href} href={href} aria-current={here(href) ? 'page' : undefined}><Icon size={21} strokeWidth={1.9} aria-hidden />{t(key)}</Link>)}<button aria-expanded={open} aria-controls="nav" onClick={() => setOpen(!open)}><Menu size={21} strokeWidth={1.9} aria-hidden />{t('menu')}</button></nav>}
    </div>
  </MeContext>;
}
export const Mark = () => <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden><rect width="32" height="32" rx="10" fill="#0a7d5f" /><rect x="8" y="8" width="7" height="7" rx="2.2" fill="#ffc44d" /><rect x="17" y="8" width="7" height="7" rx="2.2" fill="#ffc44d" /><rect x="8" y="17" width="7" height="7" rx="2.2" fill="#ffc44d" /><rect x="17" y="17" width="7" height="7" rx="2.2" fill="#ffffff52" /></svg>;
