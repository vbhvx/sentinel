import Link from 'next/link'
import { ExposureTreemap } from '@/components/risk/treemap'
import { Empty, Panel, Table, Td, Th } from '@/components/ui/bits'
import { markChecklist } from '@/server/stats'
import { DIMS, DIM_LABEL } from '@/risk/types'
import type { Dim } from '@/risk/types'
import { cn } from '@/lib/cn'
import { portfolioCtx } from '../../_data'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Exposure' }

const pct = (x: number) => `${(x * 100).toFixed(1)}%`
const money = (x: number) => Math.round(x).toLocaleString('en-US')

export default async function Exposure({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ by?: string; bucket?: string }> }) {
  const { id } = await params
  const sp = await searchParams
  const c = await portfolioCtx(id)
  if (!c.set) return <Empty title="No measured snapshot yet">Import positions first.</Empty>
  await markChecklist(c.v.user.id, 'treemap')
  const s = c.set
  const by = (sp.by === 'position' || DIMS.includes(sp.by as Dim) ? sp.by : 'sector') as Dim | 'position'
  const base = `/app/portfolios/${id}/exposure`
  const bucketKey = sp.bucket
  const dimOf = (p: (typeof s.positions)[number], d: Dim) => (d === 'asset_class' ? p.assetClass : d === 'sector' ? p.sector : d === 'region' ? p.region : d === 'currency' ? p.currency : p.side)
  const inBucket = by !== 'position' && bucketKey ? s.positions.filter((p) => dimOf(p, by) === bucketKey) : []
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[['Gross', money(s.gross)], ['Net', money(s.net)], ['Long', money(s.long)], ['Short', money(s.short)], ['Leverage', `${s.leverage.toFixed(2)}x`]].map(([l, v]) => (
          <div key={l} className="rounded-lg border border-line bg-surface p-3"><p className="text-xs text-muted">{l}</p><p className="num mt-1 text-lg font-semibold">{v}</p></div>
        ))}
      </div>
      <nav aria-label="Group by" className="flex flex-wrap gap-1 text-sm">
        {([['position', 'Position'], ...DIMS.map((d) => [d, DIM_LABEL[d]])] as [string, string][]).map(([k, l]) => (
          <Link key={k} href={`${base}?by=${k}`} aria-current={by === k ? 'true' : undefined} className={cn('rounded-md border px-3 py-1.5', by === k ? 'border-accent bg-accent text-accent-ink' : 'border-line-strong bg-surface text-ink-2 hover:bg-surface-2')}>{l}</Link>
        ))}
      </nav>
      {by === 'position' ? (
        <Panel title="By position">
          <ExposureTreemap title="Exposure by position" ccy={c.pf.base_currency} tiles={s.positions.map((p) => ({ key: p.symbol, label: p.symbol, value: p.marketValue, weight: Math.abs(p.marketValue) / s.nav, sub: p.sector }))} />
        </Panel>
      ) : (
        <>
          <Panel title={`By ${DIM_LABEL[by].toLowerCase()}`}>
            <ExposureTreemap title={`Exposure by ${DIM_LABEL[by].toLowerCase()}`} ccy={c.pf.base_currency} valueLabel="Gross as share of NAV" tiles={s.dims[by].map((b) => ({ key: b.key, label: b.key, value: b.gross, weight: b.weightNav, href: `${base}?by=${by}&bucket=${encodeURIComponent(b.key)}` }))} />
          </Panel>
          <Panel title="Ranked" className="[&>div]:p-0">
            <Table caption={`Exposure by ${DIM_LABEL[by]}`}>
              <thead><tr><Th>{DIM_LABEL[by]}</Th><Th right>Gross</Th><Th right>Net</Th><Th right>Long</Th><Th right>Short</Th><Th right>Of NAV</Th><Th right>Of gross</Th><Th right>Positions</Th></tr></thead>
              <tbody>
                {s.dims[by].map((b) => (
                  <tr key={b.key} className={b.key === bucketKey ? 'bg-surface-2' : ''}>
                    <Td><Link href={`${base}?by=${by}&bucket=${encodeURIComponent(b.key)}`} className="font-medium text-accent hover:underline">{b.key}</Link></Td>
                    <Td right mono>{money(b.gross)}</Td><Td right mono>{money(b.net)}</Td><Td right mono>{money(b.long)}</Td><Td right mono>{money(b.short)}</Td>
                    <Td right mono>{pct(b.weightNav)}</Td><Td right mono>{pct(b.share)}</Td><Td right mono>{b.count}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Panel>
          {bucketKey && (
            <Panel title={`Drill-down: ${bucketKey}`} className="[&>div]:p-0">
              <Table caption={`Positions in ${bucketKey}`}>
                <thead><tr><Th>Position</Th><Th right>Market value</Th><Th right>Weight of NAV</Th><Th right>Share of this bucket</Th></tr></thead>
                <tbody>
                  {inBucket.map((p) => {
                    const gross = s.dims[by].find((b) => b.key === bucketKey)?.gross ?? 1
                    return <tr key={p.symbol}><Td className="font-medium">{p.symbol}</Td><Td right mono>{money(p.marketValue)}</Td><Td right mono>{pct(Math.abs(p.marketValue) / s.nav)}</Td><Td right mono>{pct(Math.abs(p.marketValue) / gross)}</Td></tr>
                  })}
                  {inBucket.length === 0 && <tr><Td className="text-muted">No positions in that bucket.</Td><Td /><Td /><Td /></tr>}
                </tbody>
              </Table>
            </Panel>
          )}
        </>
      )}
      <p className="text-xs text-muted">Gross is the sum of absolute market values; net is the signed sum; leverage is gross divided by NAV. Numbers are as of {c.m!.as_of}. Simulation; not advice.</p>
    </div>
  )
}
