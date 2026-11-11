import Link from 'next/link'
import { LimitBar, WeightBars } from './bars'
import { MetricCard, NavChart } from './charts'
import type { NavPt } from './charts'
import { ExposureTreemap } from './treemap'
import { Panel, SevBadge, Table, Td, Th } from '@/components/ui/bits'
import type { Sev } from '@/components/ui/bits'
import { METRIC_DEFS, OP_WORD, formatHeadroom, formatValue } from '@/risk/limits'
import type { LimitSpec, LimitStatus, Metric } from '@/risk/limits'
import type { DrawdownStats, MetricSet } from '@/risk/types'
import { cn } from '@/lib/cn'

export interface LimitView {
  id?: string
  name: string
  metric: Metric
  scopeLabel: string
  operator: LimitSpec['operator']
  threshold: number
  value: number | null
  headroom: number | null
  status: LimitStatus
  severity: Sev
  alertId?: string | null
}

export interface DashboardModel {
  name: string
  asOf: string
  ccy: string
  set: MetricSet
  stats: DrawdownStats
  nav: NavPt[]
  limits: LimitView[]
  /** where tiles and links go; undefined on the read-only Explore page */
  base?: string
  openAlerts?: number
  worst?: Sev | null
  animate?: boolean
  note?: string
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`

export function StatusBanner({ worst, open, name, asOf, href }: { worst: Sev | null | undefined; open: number; name: string; asOf: string; href?: string }) {
  const tone = worst === 'CRITICAL' ? 'border-crit bg-crit-soft' : worst === 'WARN' ? 'border-warn bg-warn-soft' : worst === 'INFO' ? 'border-info bg-info-soft' : 'border-ok bg-ok-soft'
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3', tone)} role="status">
      <div className="flex flex-wrap items-center gap-3">
        <SevBadge sev={worst ?? null} />
        <p className="text-sm"><span className="font-medium">{name}</span>: {open === 0 ? 'every limit is within bounds' : `${open} open ${open === 1 ? 'alert' : 'alerts'}`} as of <span className="num">{asOf}</span>.</p>
      </div>
      {href && open > 0 && <Link href={href} className="text-sm font-medium underline">Review alerts</Link>}
    </div>
  )
}

/**
 * The risk dashboard: status, the five numbers that matter, exposure, concentration, drawdown and the limits. The landing hero, the Explore
 * page and every portfolio render this same component; only the data differs.
 */
export function RiskDashboard({ m, compact = false }: { m: DashboardModel; compact?: boolean }) {
  const s = m.set
  const link = (p: string) => (m.base ? `${m.base}${p}` : undefined)
  const flagged = new Set(m.limits.filter((l) => l.status === 'breach' && l.metric === 'max_position_weight').length ? s.positions.filter((p) => Math.abs(p.marketValue) / s.nav > (m.limits.find((l) => l.metric === 'max_position_weight')?.threshold ?? 1)).map((p) => p.symbol) : [])
  const posLimit = m.limits.find((l) => l.metric === 'max_position_weight' && l.operator.startsWith('<'))
  const tiles = s.positions.map((p) => ({ key: p.symbol, label: p.symbol, value: Math.abs(p.marketValue), weight: Math.abs(p.marketValue) / s.nav, sub: p.sector, href: link(`/exposure`), flag: flagged.has(p.symbol) ? 'over limit' : undefined }))
  const dd = s.maxDrawdown
  return (
    <div className="space-y-5">
      <StatusBanner worst={m.worst} open={m.openAlerts ?? 0} name={m.name} asOf={m.asOf} href={m.base ? '/app/alerts' : undefined} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <MetricCard label="Net asset value" value={`${Math.round(s.nav).toLocaleString('en-US')}`} sub={`${m.ccy}, as of ${m.asOf}`} />
        <MetricCard label="Leverage" value={`${s.leverage.toFixed(2)}x`} sub={`Gross ${Math.round(s.gross).toLocaleString('en-US')}`} href={link('/exposure')} />
        <MetricCard label="Top 5 weight" value={pct(s.top5)} sub={`Largest ${pct(s.top1)}`} tone={m.limits.some((l) => l.metric === 'top5' && l.status === 'breach') ? 'crit' : undefined} href={link('/concentration')} />
        <MetricCard label="HHI" value={s.hhi.toFixed(3)} sub={`Effective N ${s.effectiveN.toFixed(1)} positions`} href={link('/concentration')} />
        <MetricCard label="Max drawdown" value={pct(dd)} sub={m.stats.current < 0 ? `Now ${pct(m.stats.current)}, ${m.stats.daysSincePeak} days under water` : 'At a new peak'} tone={dd < -0.2 ? 'crit' : dd < -0.1 ? 'warn' : undefined} href={link('/drawdown')} />
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Panel title="Exposure by position" action={m.base ? <Link href={`${m.base}/exposure`} className="text-sm text-accent hover:underline">All views</Link> : undefined}>
          <ExposureTreemap tiles={tiles} title="Exposure by position" ccy={m.ccy} />
        </Panel>
        <Panel title="Concentration" action={m.base ? <Link href={`${m.base}/concentration`} className="text-sm text-accent hover:underline">Details</Link> : undefined}>
          <WeightBars
            title="Largest positions by weight of NAV"
            bars={s.positions.slice(0, compact ? 6 : 8).map((p) => ({ key: p.symbol, label: p.symbol, value: Math.abs(p.marketValue) / s.nav }))}
            mark={posLimit?.threshold} markLabel="the single-position limit"
            total={s.positions.slice(0, compact ? 6 : 8).reduce((a, p) => a + Math.abs(p.marketValue) / s.nav, 0)}
          />
        </Panel>
      </div>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Panel title="Drawdown from the previous peak" action={m.base ? <Link href={`${m.base}/drawdown`} className="text-sm text-accent hover:underline">Change window</Link> : undefined}>
          <NavChart points={m.nav} window={m.stats.window} ccy={m.ccy} animate={m.animate} height={compact ? 260 : 300} />
        </Panel>
        <Panel title="Limits" action={m.base ? <Link href={`${m.base}/limits`} className="text-sm text-accent hover:underline">Manage</Link> : undefined}>
          {m.limits.length === 0 ? <p className="text-sm text-muted">No limits yet. A limit turns a number into a promise: set one and the status shows here.</p> : (
            <div className="divide-y divide-line">
              {m.limits.map((l) => (
                <LimitBar key={l.id ?? l.name} name={l.name} scope={l.scopeLabel} valueText={formatValue(l.metric, l.value)} thresholdText={formatValue(l.metric, l.threshold)} opText={OP_WORD[l.operator]} value={l.value} threshold={l.threshold} op={l.operator} status={l.status} headroomText={formatHeadroom(l.metric, l.headroom)} sev={l.severity} />
              ))}
            </div>
          )}
        </Panel>
      </div>
      {!compact && (
        <Panel title="What drives the numbers" className="[&>div]:p-0">
          <Table caption="Largest contributors">
            <thead><tr><Th>Position</Th><Th>Sector</Th><Th right>Weight of NAV</Th><Th right>Share of gross</Th><Th right>Share of HHI</Th></tr></thead>
            <tbody>
              {s.positions.slice(0, 8).map((p) => (
                <tr key={p.symbol}>
                  <Td><span className="font-medium">{p.symbol}</span>{p.side === 'Short' && <span className="ml-2 text-xs text-muted">short</span>}{p.stale && <span className="ml-2 text-xs text-warn">stale price</span>}</Td>
                  <Td className="text-ink-2">{p.sector}</Td>
                  <Td right mono>{pct(Math.abs(p.marketValue) / s.nav)}</Td>
                  <Td right mono>{pct(p.absWeight)}</Td>
                  <Td right mono>{pct(s.hhi > 0 ? (p.absWeight * p.absWeight) / s.hhi : 0)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Panel>
      )}
      {m.note && <p className="text-xs text-muted">{m.note}</p>}
      <p className="sr-only">{METRIC_DEFS.hhi.what}</p>
    </div>
  )
}
