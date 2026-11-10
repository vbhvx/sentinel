import { NavChart, WindowTabs } from '@/components/risk/charts'
import { Button } from '@/components/ui/button'
import { Empty, Panel, Table, Td, Th } from '@/components/ui/bits'
import { Field, Input } from '@/components/ui/form'
import { navSeries, windowFrom } from '@/server/reads'
import { buildChain, drawdownStats } from '@/risk/drawdown'
import { portfolioCtx } from '../../_data'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Drawdown' }

const pct = (x: number) => `${(x * 100).toFixed(2)}%`
const iso = /^\d{4}-\d{2}-\d{2}$/

export default async function Drawdown({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ w?: string; from?: string; to?: string }> }) {
  const { id } = await params
  const sp = await searchParams
  const c = await portfolioCtx(id)
  const all = await navSeries(id)
  if (all.length === 0) return <Empty title="No measured snapshot yet">Import positions, or load 150 days of sample history, to see the NAV and underwater charts.</Empty>
  const newest = all[all.length - 1]!.as_of
  const custom = iso.test(sp.from ?? '') || iso.test(sp.to ?? '')
  const w = custom ? 'custom' : (['1m', '3m', '1y', 'all'].includes(sp.w ?? '') ? sp.w! : 'all')
  const from = custom ? (iso.test(sp.from ?? '') ? sp.from : undefined) : windowFrom(w, newest)
  const to = custom && iso.test(sp.to ?? '') ? sp.to : undefined
  const rows = all.filter((r) => (!from || r.as_of >= from) && (!to || r.as_of <= to))
  const chain = buildChain(rows.map((r) => ({ date: r.as_of, nav: r.nav, netFlow: r.net_flow })))
  const st = drawdownStats(chain)
  const flows = rows.filter((r) => Math.abs(r.net_flow) > 0)
  const base = `/app/portfolios/${id}/drawdown`
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <WindowTabs base={base} current={w} />
        <form method="get" action={base} className="flex flex-wrap items-end gap-2">
          <Field label="From" htmlFor="dd-from"><Input id="dd-from" name="from" type="date" defaultValue={from ?? ''} className="w-40" /></Field>
          <Field label="To" htmlFor="dd-to"><Input id="dd-to" name="to" type="date" defaultValue={to ?? ''} className="w-40" /></Field>
          <Button type="submit" variant="secondary">Apply window</Button>
        </form>
      </div>
      <Panel title={`NAV and underwater, ${rows[0]?.as_of ?? ''} to ${rows[rows.length - 1]?.as_of ?? ''}`}>
        <NavChart points={chain.map((r) => ({ as_of: r.date, nav: r.nav, drawdown: r.dd }))} window={st.window} ccy={c.pf.base_currency} />
      </Panel>
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="In this window">
          <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-2 text-sm">
            <dt className="text-ink-2">Current drawdown</dt><dd className="num text-right">{pct(st.current)}</dd>
            <dt className="text-ink-2">Maximum drawdown</dt><dd className="num text-right font-medium">{pct(st.max)}</dd>
            <dt className="text-ink-2">Peak</dt><dd className="num text-right">{st.peakDate ?? 'none'}</dd>
            <dt className="text-ink-2">Trough</dt><dd className="num text-right">{st.troughDate ?? 'none'}</dd>
            <dt className="text-ink-2">Recovery</dt><dd className="num text-right">{st.max < 0 ? (st.recoveryDate ?? 'not yet recovered') : 'n/a'}</dd>
            <dt className="text-ink-2">Days since the last peak</dt><dd className="num text-right">{st.daysSincePeak}</dd>
            <dt className="text-ink-2">Time under water now</dt><dd className="num text-right">{st.underwaterDays} days</dd>
            <dt className="text-ink-2">Observations</dt><dd className="num text-right">{rows.length}</dd>
          </dl>
          <p className="mt-4 text-xs text-muted">A custom or preset window restarts the index at its first date, so these numbers describe the window alone. The portfolio&apos;s drawdown to date (all history) is {pct(c.m?.max_drawdown ?? 0)}.</p>
        </Panel>
        <Panel title="Cash flows in this window" className="[&>div]:p-0">
          <div className="border-b border-line p-4 text-sm text-ink-2">Deposits and withdrawals are taken out of each day&apos;s return before the index is chained, so they never look like gains or losses.</div>
          {flows.length === 0 ? <p className="p-4 text-sm text-muted">No external flows were recorded in this window.</p> : (
            <Table caption="External cash flows">
              <thead><tr><Th>Date</Th><Th right>Net flow</Th><Th right>NAV</Th><Th right>Day return (adjusted)</Th></tr></thead>
              <tbody>{flows.map((f) => <tr key={f.as_of}><Td mono>{f.as_of}</Td><Td right mono>{Math.round(f.net_flow).toLocaleString('en-US')}</Td><Td right mono>{Math.round(f.nav).toLocaleString('en-US')}</Td><Td right mono>{pct(chain.find((r) => r.date === f.as_of)?.ret ?? 0)}</Td></tr>)}</tbody>
            </Table>
          )}
        </Panel>
      </div>
    </div>
  )
}
