import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Badge, Panel, StatusBadge, Table, Td, Th } from '@/components/ui/bits'
import { one } from '@/server/db'
import { holdingsOf } from '@/server/reads'
import type { MetricsRow, SnapshotRow } from '@/server/reads'
import { isId } from '@/server/ids'
import { portfolioCtx } from '../../../_data'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Snapshot' }

export default async function SnapshotPage({ params }: { params: Promise<{ id: string; snapshotId: string }> }) {
  const { id, snapshotId } = await params
  await portfolioCtx(id)
  if (!isId('snap', snapshotId)) notFound()
  const s = await one<SnapshotRow>('SELECT id, portfolio_id, as_of, source, net_flow, cash, version, status, error, created_at, updated_at, created_by FROM snapshots WHERE id = $1 AND portfolio_id = $2', [snapshotId, id])
  if (!s) notFound()
  const [m, holdings] = await Promise.all([one<MetricsRow>('SELECT * FROM metrics WHERE snapshot_id = $1', [snapshotId]), holdingsOf(snapshotId)])
  return (
    <div className="space-y-6">
      <p className="text-sm"><Link href={`/app/portfolios/${id}/history`} className="text-accent hover:underline">&larr; History</Link></p>
      <Panel title={`Snapshot of ${s.as_of}`} action={<StatusBadge status={s.status} />}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[auto_1fr_auto_1fr]">
          <dt className="text-muted">Source</dt><dd>{s.source}</dd><dt className="text-muted">Version</dt><dd className="num">{s.version}</dd>
          <dt className="text-muted">Cash</dt><dd className="num">{Number(s.cash).toLocaleString('en-US')}</dd><dt className="text-muted">Net flow</dt><dd className="num">{Number(s.net_flow).toLocaleString('en-US')}</dd>
          <dt className="text-muted">Created by</dt><dd>{s.created_by}</dd><dt className="text-muted">Updated</dt><dd className="num">{s.updated_at.toISOString().slice(0, 16).replace('T', ' ')}</dd>
        </dl>
        {s.error && <p role="alert" className="mt-3 text-sm text-crit">Could not be measured: {s.error}</p>}
      </Panel>
      {m && (
        <Panel title="Stored metrics">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-4">
            {([['NAV', m.nav.toFixed(2)], ['Gross', m.gross.toFixed(2)], ['Net', m.net.toFixed(2)], ['Leverage', m.leverage.toFixed(3)], ['Top 5', m.top5.toFixed(4)], ['HHI', m.hhi.toFixed(4)], ['Effective N', m.effective_n.toFixed(3)], ['Drawdown', m.drawdown.toFixed(4)], ['Max drawdown', m.max_drawdown.toFixed(4)], ['Coverage', `${m.coverage_pct.toFixed(1)}%`], ['VaR 95 (historical)', m.var95 === null ? 'insufficient history' : m.var95.toFixed(4)], ['VaR 99 (historical)', m.var99 === null ? 'insufficient history' : m.var99.toFixed(4)]] as const).map(([k, v]) => <div key={k}><dt className="text-xs text-muted">{k}</dt><dd className="num">{v}</dd></div>)}
          </dl>
          <p className="mt-4 break-all text-xs text-muted">model_version <span className="num text-ink">{m.model_version}</span>, inputs_hash <span className="num text-ink">{m.inputs_hash}</span>. Recomputing this snapshot gives the same hash.</p>
        </Panel>
      )}
      <Panel title={`Holdings (${holdings.length})`} className="[&>div]:p-0">
        <Table caption="Holdings in this snapshot">
          <thead><tr><Th>Symbol</Th><Th right>Quantity</Th><Th right>Price</Th><Th right>Market value</Th><Th>Sector</Th><Th>Flags</Th></tr></thead>
          <tbody>{holdings.map((h) => <tr key={h.symbol}><Td className="font-medium">{h.symbol}</Td><Td right mono>{Number(h.quantity).toLocaleString('en-US')}</Td><Td right mono>{h.price_used ?? 'none'}</Td><Td right mono>{h.excluded ? 'excluded' : Math.round(Number(h.market_value)).toLocaleString('en-US')}</Td><Td className="text-ink-2">{h.sector}</Td><Td>{h.excluded ? <Badge tone="crit">excluded</Badge> : h.stale ? <Badge tone="warn">stale</Badge> : null}</Td></tr>)}</tbody>
        </Table>
      </Panel>
    </div>
  )
}
