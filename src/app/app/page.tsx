import Link from 'next/link'
import { Checklist } from '@/components/app/checklist'
import { LinkButton } from '@/components/ui/button'
import { Empty, Meter, PageHead, Panel, SevBadge, StatusBadge, Table, Td, Th, fmtDate, fmtMoney } from '@/components/ui/bits'
import { listAlerts } from '@/server/alerts'
import { portfolioSummaries } from '@/server/analysis'
import { usage } from '@/server/billing'
import { listPortfolios } from '@/server/portfolios'
import { can, userPrincipal } from '@/server/principal'
import { requireViewer } from '@/server/session'
import { checklist, recentActivity } from '@/server/stats'
import { PLANS } from '@/lib/plans'

export const metadata = { title: 'Dashboard' }

export default async function Dashboard() {
  const v = await requireViewer()
  const p = userPrincipal(v.user, v.ws.id, v.ws.role)
  const list = await listPortfolios(p)
  const [rows, open, u, items, activity] = await Promise.all([
    portfolioSummaries(v.ws.id, list.map((x) => x.id)),
    listAlerts(p, { status: ['open', 'acknowledged'], limit: 6 }),
    usage(v.ws.id),
    checklist(v.user, v.ws.id),
    recentActivity(v.ws.id, 7),
  ])
  const plan = PLANS[v.ws.plan]
  const first = list[0]
  const edit = can(p, 'edit')
  const done = items.every((i) => i.done)
  return (
    <>
      <PageHead title={`Good to see you, ${v.user.name.split(' ')[0]}`} sub={`${v.ws.name}, ${plan.name} plan. Simulation; not advice.`} />
      <div className="mb-6 flex flex-wrap gap-2" aria-label="Quick actions">
        {edit && <LinkButton href={first ? `/app/portfolios/${first.id}/import` : '/app/portfolios'}>Import positions</LinkButton>}
        {edit && <LinkButton href={first ? `/app/portfolios/${first.id}/limits` : '/app/portfolios'} variant="secondary">Add limit</LinkButton>}
        <LinkButton href="/app/alerts" variant="secondary">Open alerts{open.items.length ? ` (${open.items.length})` : ''}</LinkButton>
        <LinkButton href="/app/help" variant="ghost">Get help</LinkButton>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <Panel title="Portfolios" action={<Link href="/app/portfolios" className="text-sm text-accent hover:underline">All portfolios</Link>} className="[&>div]:p-0">
            {rows.length === 0 ? <div className="p-4"><Empty title="No portfolios yet">Create your first one, then import positions.</Empty></div> : (
              <Table caption="Portfolios with NAV, worst severity and open alerts">
                <thead><tr><Th>Portfolio</Th><Th right>NAV</Th><Th>Snapshot</Th><Th>Worst severity</Th><Th right>Open alerts</Th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <Td><Link href={`/app/portfolios/${r.id}`} className="font-medium text-accent hover:underline">{r.name}</Link></Td>
                      <Td right mono>{r.nav === null ? 'no data' : fmtMoney(r.nav, r.base_currency)}</Td>
                      <Td className="text-muted">{r.as_of ? fmtDate(r.as_of) : 'none'} {r.status && r.status !== 'ready' && <StatusBadge status={r.status} />}</Td>
                      <Td><SevBadge sev={r.open_alerts ? r.worst : null} /></Td>
                      <Td right mono>{r.open_alerts}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Panel>
          <Panel title="Open alerts" action={<Link href="/app/alerts" className="text-sm text-accent hover:underline">All alerts</Link>} className="[&>div]:p-0">
            {open.items.length === 0 ? <p className="p-4 text-sm text-muted">Nothing open. Limits are checked on every new snapshot.</p> : (
              <ul className="divide-y divide-line">
                {open.items.map((a) => (
                  <li key={a.id}>
                    <Link href={`/app/alerts/${a.id}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-surface-2">
                      <span className="min-w-0"><span className="block truncate text-sm font-medium">{a.title}</span><span className="text-xs text-muted">{a.portfolio_name}, {a.as_of ? fmtDate(a.as_of) : ''}</span></span>
                      <span className="flex items-center gap-2"><SevBadge sev={a.severity} /><StatusBadge status={a.status} /></span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Recent activity" className="[&>div]:p-0">
            {activity.length === 0 ? <p className="p-4 text-sm text-muted">Nothing yet.</p> : (
              <ul className="divide-y divide-line text-sm">{activity.map((a) => <li key={a.id} className="flex flex-wrap justify-between gap-2 px-4 py-2"><span><span className="text-ink-2">{a.actor_label}</span> <span className="num text-xs">{a.action}</span> {a.target && <span className="num text-xs text-muted">{a.target.slice(0, 24)}</span>}</span><span className="text-xs text-muted">{fmtDate(a.created_at, v.user.timezone)}</span></li>)}</ul>
            )}
          </Panel>
        </div>
        <div className="space-y-6">
          {!done && <Panel title="Get started"><Checklist items={items} /></Panel>}
          <Panel title="Plan usage" action={<Link href="/app/settings/billing" className="text-sm text-accent hover:underline">Billing</Link>}>
            <div className="space-y-4">
              <Meter label="Portfolios" used={u.portfolios} limit={plan.portfolios} />
              <Meter label="Positions" used={u.positions} limit={plan.positions} />
              <Meter label="Limits" used={u.limits} limit={plan.limits} />
            </div>
          </Panel>
        </div>
      </div>
    </>
  )
}
