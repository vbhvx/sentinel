import { WhatIf } from '@/components/app/whatif'
import { WeightBars } from '@/components/risk/bars'
import { MetricCard } from '@/components/risk/charts'
import { Empty, Panel, Table, Td, Th } from '@/components/ui/bits'
import { limitReadings } from '@/server/limits'
import { portfolioCtx } from '../../_data'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Concentration' }

const pct = (x: number) => `${(x * 100).toFixed(1)}%`

export default async function Concentration({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const c = await portfolioCtx(id)
  if (!c.set) return <Empty title="No measured snapshot yet">Import positions first.</Empty>
  const s = c.set
  const lims = (await limitReadings(c.p, id)).filter((l) => l.enabled)
  const posLimit = lims.find((l) => l.metric === 'max_position_weight' && l.operator.startsWith('<'))
  const top = s.positions.slice(0, 10)
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        <MetricCard label="Top 1" value={pct(s.top1)} sub="of gross" />
        <MetricCard label="Top 3" value={pct(s.top3)} />
        <MetricCard label="Top 5" value={pct(s.top5)} />
        <MetricCard label="Top 10" value={pct(s.top10)} />
        <MetricCard label="HHI" value={s.hhi.toFixed(3)} sub={`Equal weights would give ${s.positionCount ? (1 / (s.positionCount - s.excludedCount || 1)).toFixed(3) : 'n/a'}`} />
        <MetricCard label="Effective N" value={s.effectiveN.toFixed(2)} sub={`of ${s.positionCount - s.excludedCount} positions`} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Largest positions, weight of NAV">
          <WeightBars title="Largest positions" bars={top.map((p) => ({ key: p.symbol, label: p.symbol, value: Math.abs(p.marketValue) / s.nav }))} mark={posLimit ? Number(posLimit.threshold) : undefined} markLabel="the single-position limit" />
        </Panel>
        <Panel title="Sector and asset class">
          <div className="space-y-5">
            <div><p className="mb-2 text-sm text-muted">Sector HHI <span className="num text-ink">{s.sectorHhi.toFixed(3)}</span></p><WeightBars title="Sectors, share of gross" bars={s.dims.sector.slice(0, 6).map((b) => ({ key: b.key, label: b.key, value: b.share }))} /></div>
            <div><p className="mb-2 text-sm text-muted">Asset class HHI <span className="num text-ink">{s.assetHhi.toFixed(3)}</span></p><WeightBars title="Asset classes, share of gross" bars={s.dims.asset_class.slice(0, 5).map((b) => ({ key: b.key, label: b.key, value: b.share }))} /></div>
          </div>
        </Panel>
      </div>
      <Panel title="What drives the concentration" className="[&>div]:p-0">
        <Table caption="Contribution of each position to HHI">
          <thead><tr><Th>Position</Th><Th>Sector</Th><Th right>Weight of NAV</Th><Th right>Absolute weight</Th><Th right>Share of HHI</Th></tr></thead>
          <tbody>{top.map((p) => <tr key={p.symbol}><Td className="font-medium">{p.symbol}{p.stale && <span className="ml-2 text-xs text-warn">stale price</span>}</Td><Td className="text-ink-2">{p.sector}</Td><Td right mono>{pct(Math.abs(p.marketValue) / s.nav)}</Td><Td right mono>{pct(p.absWeight)}</Td><Td right mono>{pct(s.hhi > 0 ? (p.absWeight ** 2) / s.hhi : 0)}</Td></tr>)}</tbody>
        </Table>
      </Panel>
      <Panel title="What if">
        <p className="mb-4 max-w-2xl text-sm text-ink-2">Apply a hypothetical trade to the latest holdings and see how the measures and your limits would move. Nothing is saved, and no order exists anywhere.</p>
        <WhatIf portfolioId={id} symbols={s.positions.map((p) => p.symbol)} />
      </Panel>
    </div>
  )
}
