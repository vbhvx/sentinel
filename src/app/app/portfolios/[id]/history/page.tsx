import Link from 'next/link'
import { NavChart, TrendChart, WindowTabs } from '@/components/risk/charts'
import { ActionForm, Field, Input, Textarea } from '@/components/ui/form'
import { Empty, Panel, StatusBadge, Table, Td, Th } from '@/components/ui/bits'
import { holdingsOf, listSnapshots, navSeries, series, windowFrom } from '@/server/reads'
import { buildChain, drawdownStats } from '@/risk/drawdown'
import { toCsv } from '@/risk/csv'
import { addDays, todayDate } from '@/risk/sample'
import { portfolioCtx } from '../../_data'
import { addSnapshotAction } from '../../actions'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'History' }

export default async function History({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ w?: string }> }) {
  const { id } = await params
  const sp = await searchParams
  const c = await portfolioCtx(id)
  const w = ['1m', '3m', '1y', 'all'].includes(sp.w ?? '') ? sp.w! : '3m'
  const snaps = await listSnapshots(id)
  const newestDate = c.m?.as_of
  const from = windowFrom(w, newestDate)
  const [hhi, top5, lev, dd, nav] = await Promise.all([series(id, 'hhi', { from }), series(id, 'top5', { from }), series(id, 'leverage', { from }), series(id, 'drawdown', { from }), navSeries(id, from)])
  const chain = buildChain(nav.map((r) => ({ date: r.as_of, nav: r.nav, netFlow: r.net_flow })))
  const stats = drawdownStats(chain)
  const prefill = c.m ? toCsv(['symbol', 'quantity', 'price', 'currency'], (await holdingsOf(c.m.snapshot_id)).map((h) => [h.symbol, h.quantity, h.price_used ?? '', h.currency])) : 'symbol,quantity,price,currency\n'
  const lastDate = snaps[0]?.as_of
  const nextDate = lastDate && lastDate >= todayDate() ? todayDate() : todayDate()
  void addDays
  const window = stats.window
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <WindowTabs base={`/app/portfolios/${id}/history`} current={w} />
        <p className="text-xs text-muted">The shaded band is the maximum-drawdown window inside the selected range.</p>
      </div>
      {c.m ? (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <TrendChart title="HHI" points={hhi} fmtValue={(v) => v.toFixed(3)} window={window} />
            <TrendChart title="Top 5 weight" points={top5} fmtValue={(v) => `${(v * 100).toFixed(1)}%`} window={window} />
            <TrendChart title="Leverage" points={lev} fmtValue={(v) => `${v.toFixed(2)}x`} window={window} />
            <TrendChart title="Drawdown" points={dd} fmtValue={(v) => `${(v * 100).toFixed(1)}%`} window={window} />
          </div>
          <Panel title="NAV and drawdown in this range"><NavChart points={chain.map((r) => ({ as_of: r.date, nav: r.nav, drawdown: r.dd }))} window={window} ccy={c.pf.base_currency} /></Panel>
        </>
      ) : <Empty title="No measured snapshot yet">Add a snapshot below, or import positions.</Empty>}
      <Panel title="Snapshots" className="[&>div]:p-0">
        {snaps.length === 0 ? <p className="p-4 text-sm text-muted">None yet.</p> : (
          <Table caption="Snapshots, newest first">
            <thead><tr><Th>Date</Th><Th>Status</Th><Th right>Positions</Th><Th right>NAV</Th><Th right>HHI</Th><Th right>Net flow</Th><Th>Source</Th><Th right>Version</Th></tr></thead>
            <tbody>
              {snaps.slice(0, 60).map((s) => (
                <tr key={s.id}>
                  <Td><Link href={`/app/portfolios/${id}/history/${s.id}`} className="num text-accent hover:underline">{s.as_of}</Link></Td>
                  <Td><StatusBadge status={s.status} />{s.error && <span className="ml-2 text-xs text-crit">{s.error.slice(0, 80)}</span>}</Td>
                  <Td right mono>{s.positions}</Td><Td right mono>{s.nav === null ? '' : Math.round(s.nav).toLocaleString('en-US')}</Td><Td right mono>{s.hhi === null ? '' : s.hhi.toFixed(3)}</Td>
                  <Td right mono>{Number(s.net_flow) ? Math.round(Number(s.net_flow)).toLocaleString('en-US') : ''}</Td><Td className="text-muted">{s.source}</Td><Td right mono>{s.version}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
      {c.canEdit && (
        <Panel title="Add a snapshot">
          <p className="mb-4 max-w-2xl text-sm text-ink-2">The positions below are the latest ones. Change a quantity or a price, pick a date and save: the metrics and limits run straight away. A date that already has a snapshot is replaced. To try the breach in the quick start, import the next-day sample on the <Link href={`/app/portfolios/${id}/import`} className="text-accent underline">Import</Link> tab.</p>
          <ActionForm action={addSnapshotAction} submit="Save snapshot and check limits" keep>
            <input type="hidden" name="portfolio" value={id} />
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Date" htmlFor="h-date"><Input id="h-date" name="as_of" type="date" defaultValue={nextDate} required /></Field>
              <Field label="Cash" htmlFor="h-cash"><Input id="h-cash" name="cash" inputMode="decimal" defaultValue={c.m ? String(Math.round(c.m.nav - c.m.net)) : '0'} /></Field>
              <Field label="Net flow of the day" htmlFor="h-flow"><Input id="h-flow" name="net_flow" inputMode="decimal" defaultValue="0" /></Field>
            </div>
            <Field label="Positions (CSV)" htmlFor="h-csv"><Textarea id="h-csv" name="csv" rows={10} defaultValue={prefill} className="num text-[13px]" /></Field>
          </ActionForm>
        </Panel>
      )}
    </div>
  )
}
