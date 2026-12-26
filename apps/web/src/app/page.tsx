'use client';
import { Banknote, CircleAlert, HandCoins, Plus, TrendingUp, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useCan, useMe } from '@/components/shell';
import { Avatar, Chart, Head, Loaded, Sheet, Status, useApi } from '@/components/ui';
import { useI18n } from '@/i18n';

export default function Dashboard() {
  const { t, f } = useI18n(), me = useMe(), can = useCan(), q = useApi('/dashboard');
  return <><Head title={t('dash.hello', { name: me.firstName })} sub={q.data && f.date(q.data.today)} />
    <Loaded q={q}>{(d) => { const expected = d.collectedToday + d.dueToday, share = expected ? (d.collectedToday / expected) * 100 : 0; return <>{d.setup && !d.setup.loans && <Setup d={d.setup} />}
      <section className="today"><div><h2>{t('dash.collected_today')}</h2><p className="sum">{f.money(d.collectedToday)}</p><div className="meter" role="img" aria-label={f.pct(share, 0)}><b style={{ width: `${share}%` }} /></div><div className="under"><span>{d.dueToday > 0 ? t('dash.still', { amount: f.money(d.dueToday) }) : expected ? t('dash.all_in') : ''}</span><span>{t('rep.n_receipts', { n: d.receiptsToday })}</span></div></div>
        <div className="go">{can('repayments.create') && <Link className="btn primary" href="/collections"><HandCoins size={18} aria-hidden />{t('pay.action')}</Link>}{can('loans.create') && <Link className="btn" href="/loans/new"><Plus size={18} aria-hidden />{t('loan.new')}</Link>}</div></section>
      <dl className="figures">{([[Wallet, '', t('outstanding_principal'), f.short(d.outstanding), t('dash.active_loans', { n: d.activeLoans }), false], [CircleAlert, d.overdue ? 'warn' : '', t('overdue'), f.money(d.overdue), t('dash.overdue_loans', { n: d.overdueLoans }), d.overdue > 0], [Banknote, 'gold', t('par30'), f.pct(d.par30), t('par30_hint'), d.par30 > 5], [TrendingUp, 'sky', t('repayment_rate'), f.pct(d.repaymentRate), t('last_30_days'), false]] as const).map(([Icon, tone, label, value, note, bad]) => <div className="stat" key={label}><span className={`ico ${tone}`}><Icon size={19} strokeWidth={1.9} aria-hidden /></span><div><dt>{label}</dt><dd className={bad ? 'late' : ''}>{value}</dd><small>{note}</small></div></div>)}</dl>
      <div className="cols lead"><Sheet title={t('dash.money_flow')}><Chart kind="area" label={t('dash.money_flow')} format={f.compact} series={[{ name: t('disbursed'), color: 'var(--turmeric)' }, { name: t('collected'), color: 'var(--leaf)' }]} data={d.months.map((m: any) => ({ label: f.month(m.month), values: [m.disbursed, m.collected] }))} /></Sheet>
        <Sheet title={t('dash.par_trend')}><Chart label={t('dash.par_trend')} format={(n) => f.pct(n, n % 1 ? 1 : 0)} series={[{ name: t('par30'), color: 'var(--chilli)' }]} data={d.months.map((m: any) => ({ label: f.month(m.month), values: [m.par30] }))} height={264} /></Sheet></div>
      <div className="cols"><Sheet flush title={t('dash.meetings')} actions={<Link href="/meetings">{t('see_all')}</Link>}>{d.meetings.length ? <ul className="rows">{d.meetings.map((m: any) => <li key={m.id}><Link href={`/meetings/${m.id}`}><span className={`when ${m.status === 'completed' ? 'done' : m.heldOn < d.today ? 'old' : ''}`}>{m.heldOn < d.today ? f.dayMonth(m.heldOn) : m.startTime}</span><span><b>{m.centreName}</b><span className="small soft">{m.venue}</span></span><span className="end">{m.status === 'completed' ? <Status value={m.status} /> : <><b>{f.money(m.due)}</b><span className="small soft">{t('due')}</span></>}</span></Link></li>)}</ul> : <p className="empty">{t('dash.no_meetings')}</p>}</Sheet>
        <Sheet flush title={t('dash.waiting')} actions={d.pendingWriteOffs > 0 && can('writeoffs.approve') ? <Link href="/write-offs">{t('dash.write_offs', { n: d.pendingWriteOffs })}</Link> : undefined}>{d.waiting.length ? <ul className="rows">{d.waiting.map((l: any) => <li key={l.id}><Link href={`/loans/${l.id}`}><Avatar name={l.borrower} /><span><b>{l.borrower}</b><span className="small soft">{f.money(l.principal)}</span></span><span className="end"><Status value={l.status} tone="wait" /></span></Link></li>)}</ul> : <p className="empty">{t('dash.nothing_waiting')}</p>}</Sheet></div>
    </>; }}</Loaded></>;
}

/** On an empty system: what to enter, in order, before the first loan. */
function Setup({ d }: { d: Record<string, number> }) {
  const { t } = useI18n(), steps = [['branches', '/branches', t('branch.add')], ['centres', '/centres/new', t('centre.add')], ['clients', '/clients/new', t('client.add')], ['products', '/products', t('product.add')], ['loans', '/loans/new', t('setup.loan')]] as const;
  return <Sheet flush title={t('setup.title')}><ul className="rows">{steps.map(([k, href, label], i) => <li key={k}><Link href={href}><span className={`when ${d[k] ? 'done' : ''}`}>{i + 1}</span><span><b>{label}</b></span>{d[k] > 0 && <span className="end"><Status value="completed" /></span>}</Link></li>)}</ul></Sheet>;
}
