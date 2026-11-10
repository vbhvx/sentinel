import Link from 'next/link'
import { Empty, Meter, PageHead, Panel, SevBadge, Table, Td, Th, fmtDate, fmtMoney } from '@/components/ui/bits'
import { portfolioSummaries } from '@/server/analysis'
import { usage } from '@/server/billing'
import { listPortfolios } from '@/server/portfolios'
import { userPrincipal } from '@/server/principal'
import { requireViewer } from '@/server/session'
import { dailyActivity } from '@/server/stats'
import { PLANS } from '@/lib/plans'

export const metadata = { title: 'Analytics' }
export const dynamic = 'force-dynamic'

export default async function AnalyticsPage() {
  const v = await requireViewer()
  const p = userPrincipal(v.user, v.ws.id, v.ws.role)
  const list = await listPortfolios(p)
  const [rows, activity, u] = await Promise.all([
    portfolioSummaries(v.ws.id, list.map((x) => x.id)),
    dailyActivity(v.ws.id, 30),
    usage(v.ws.id),
  ])
  const plan = PLANS[v.ws.plan]
  const totalSnapshots = activity.reduce((a, r) => a + r.snapshots, 0)
  const totalFailed = activity.reduce((a, r) => a + r.failed, 0)
  const totalAlerts = activity.reduce((a, r) => a + r.alerts_opened, 0)
  const maxDay = Math.max(1, ...activity.map((r) => Math.max(r.snapshots, r.alerts_opened)))
  const totalNav = rows.reduce((a, r) => a + (r.nav ?? 0), 0)

  return (
    <>
      <PageHead
        title="Analytics"
        sub="Workspace ingestion, alert trends over the last 30 days, and plan usage. Simulation; not advice."
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Panel>
          <p className="text-xs text-muted">Snapshots (30d)</p>
          <p className="num mt-1 text-2xl font-semibold">{totalSnapshots}</p>
        </Panel>
        <Panel>
          <p className="text-xs text-muted">Failed snapshots (30d)</p>
          <p className="num mt-1 text-2xl font-semibold">{totalFailed}</p>
        </Panel>
        <Panel>
          <p className="text-xs text-muted">Alerts opened (30d)</p>
          <p className="num mt-1 text-2xl font-semibold">{totalAlerts}</p>
        </Panel>
        <Panel>
          <p className="text-xs text-muted">Aggregate NAV (nominal)</p>
          <p className="num mt-1 text-2xl font-semibold">{rows.some((r) => r.nav !== null) ? fmtMoney(totalNav, rows[0]?.base_currency ?? 'USD') : 'n/a'}</p>
        </Panel>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Panel title="Daily activity (last 30 days)">
          <div className="space-y-4">
            <div className="flex h-36 items-end gap-1" role="img" aria-label={`30-day chart showing ${totalSnapshots} snapshots and ${totalAlerts} alerts opened`}>
              {activity.map((d) => {
                const sh = Math.round((d.snapshots / maxDay) * 100)
                const ah = Math.round((d.alerts_opened / maxDay) * 100)
                return (
                  <div key={d.day} className="flex h-full flex-1 flex-col items-center justify-end gap-0.5" title={`${d.day}: ${d.snapshots} snapshots, ${d.alerts_opened} alerts`}>
                    {ah > 0 && <div className="w-full rounded-t bg-crit/80" style={{ height: `${Math.max(6, ah)}%` }} />}
                    {sh > 0 && <div className="w-full rounded-t bg-accent" style={{ height: `${Math.max(6, sh)}%` }} />}
                    {sh === 0 && ah === 0 && <div className="h-[2px] w-full bg-line" />}
                  </div>
                )
              })}
            </div>
            <div className="flex justify-between text-xs text-muted">
              <span className="num">{activity[0]?.day}</span>
              <span className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-accent" aria-hidden />Snapshots</span>
                <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-crit/80" aria-hidden />Alerts opened</span>
              </span>
              <span className="num">{activity[activity.length - 1]?.day}</span>
            </div>
          </div>
        </Panel>

        <Panel title="Plan usage" action={<Link href="/app/settings/billing" className="text-sm text-accent hover:underline">Billing</Link>}>
          <div className="space-y-4">
            <Meter label="Portfolios" used={u.portfolios} limit={plan.portfolios} />
            <Meter label="Positions" used={u.positions} limit={plan.positions} />
            <Meter label="Limits" used={u.limits} limit={plan.limits} />
          </div>
          <p className="mt-4 text-xs text-muted">Plan: {plan.name}. Retention: {Math.round(plan.retentionDays / 365)} year{plan.retentionDays >= 730 ? 's' : ''} of snapshot history.</p>
        </Panel>
      </div>

      <Panel title="Portfolio overview" className="mt-6 [&>div]:p-0">
        {rows.length === 0 ? (
          <div className="p-4"><Empty title="No portfolios yet">Create one in Portfolios to start tracking risk trends.</Empty></div>
        ) : (
          <Table caption="Portfolio risk summary">
            <thead>
              <tr>
                <Th>Portfolio</Th>
                <Th right>NAV</Th>
                <Th>Last snapshot</Th>
                <Th>Worst severity</Th>
                <Th right>Open alerts</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <Td><Link href={`/app/portfolios/${r.id}`} className="font-medium text-accent hover:underline">{r.name}</Link></Td>
                  <Td right mono>{r.nav === null ? 'no data' : fmtMoney(r.nav, r.base_currency)}</Td>
                  <Td className="text-muted">{r.as_of ? fmtDate(r.as_of) : 'none'}</Td>
                  <Td><SevBadge sev={r.open_alerts ? r.worst : null} /></Td>
                  <Td right mono>{r.open_alerts}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
    </>
  )
}
