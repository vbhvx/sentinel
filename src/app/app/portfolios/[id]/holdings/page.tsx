import Link from 'next/link'
import { Badge, Empty, Panel, Table, Td, Th } from '@/components/ui/bits'
import { holdingsOf } from '@/server/reads'
import { portfolioCtx } from '../../_data'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Holdings' }

const money = (x: string | number) => Math.round(Number(x)).toLocaleString('en-US')

export default async function Holdings({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const c = await portfolioCtx(id)
  if (!c.m) return <Empty title="No measured snapshot yet">Import positions first.</Empty>
  const rows = await holdingsOf(c.m.snapshot_id)
  const nav = c.m.nav
  const cov = c.m.coverage_pct
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <p>Snapshot <span className="num">{c.m.as_of}</span>, {rows.length} positions, NAV <span className="num">{money(nav)}</span> {c.pf.base_currency}</p>
        <p className={cov < 90 ? 'font-medium text-crit' : 'text-ink-2'}>Price coverage <span className="num">{cov.toFixed(1)}%</span>{cov < 90 && ' (below 90%: a data-quality alert is open)'}</p>
        <p className="text-muted">Stale limit {c.pf.stale_limit_days} days</p>
        <Link href="/app/classifications" className="text-accent underline">Override a classification</Link>
      </div>
      <Panel className="[&>div]:p-0">
        <Table caption={`Holdings as of ${c.m.as_of}`}>
          <thead><tr><Th>Symbol</Th><Th right>Quantity</Th><Th right>Price used</Th><Th>Priced on</Th><Th right>FX</Th><Th right>Market value</Th><Th right>Weight</Th><Th>Class</Th><Th>Sector</Th><Th>Region</Th><Th>Flags</Th></tr></thead>
          <tbody>
            {rows.map((h) => (
              <tr key={h.symbol} className={h.excluded ? 'opacity-70' : ''}>
                <Td className="font-medium">{h.symbol}</Td>
                <Td right mono>{Number(h.quantity).toLocaleString('en-US')}</Td>
                <Td right mono>{h.price_used === null ? 'none' : Number(h.price_used).toLocaleString('en-US', { maximumFractionDigits: 4 })}</Td>
                <Td className="text-muted">{h.price_date ?? ''}</Td>
                <Td right mono>{Number(h.fx_rate) === 1 ? '1' : Number(h.fx_rate).toFixed(4)}</Td>
                <Td right mono>{h.excluded ? 'excluded' : money(h.market_value)}</Td>
                <Td right mono>{h.excluded ? '' : `${(Math.abs(Number(h.market_value)) / nav * 100).toFixed(1)}%`}</Td>
                <Td className="text-ink-2">{h.asset_class}</Td><Td className="text-ink-2">{h.sector}</Td><Td className="text-ink-2">{h.region}</Td>
                <Td>{h.excluded ? <Badge tone="crit">excluded: price too old</Badge> : h.stale ? <Badge tone="warn">stale price</Badge> : Number(h.quantity) < 0 ? <Badge>short</Badge> : null}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Panel>
      <p className="text-xs text-muted">Market values are in {c.pf.base_currency}, converted at fixed simulated rates. Excluded positions have no usable price within the stale limit and are left out of every measure; coverage shows how many that is.</p>
    </div>
  )
}
