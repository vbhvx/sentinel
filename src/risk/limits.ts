import { DIMS } from './types'
import type { Contributor, Dim, MetricSet } from './types'

/** The only metrics a limit can name. Anything else is rejected, and no SQL is ever built from a limit definition (SYSTEM_ARCH 10.3). */
export const METRICS = [
  'max_position_weight', 'bucket_weight', 'leverage', 'gross_exposure', 'net_exposure_pct', 'top1', 'top3', 'top5', 'top10', 'hhi', 'effective_n',
  'sector_hhi', 'asset_hhi', 'drawdown', 'max_drawdown', 'coverage_pct', 'var95', 'var99',
] as const
export type Metric = (typeof METRICS)[number]
export const OPERATORS = ['>', '>=', '<', '<='] as const
export type Operator = (typeof OPERATORS)[number]
export const SEVERITIES = ['INFO', 'WARN', 'CRITICAL'] as const
export type Severity = (typeof SEVERITIES)[number]

/** pct: a ratio shown as a percentage. points: already in percentage points. money: base-currency amount. */
export type Kind = 'pct' | 'points' | 'ratio' | 'num' | 'x' | 'money'
export interface MetricDef { id: Metric; label: string; kind: Kind; what: string; scoped?: boolean }

export const METRIC_DEFS: Record<Metric, MetricDef> = {
  max_position_weight: { id: 'max_position_weight', label: 'Single position weight', kind: 'pct', what: 'Largest |market value| divided by NAV.' },
  bucket_weight: { id: 'bucket_weight', label: 'Sector, asset class, region or currency weight', kind: 'pct', scoped: true, what: 'Gross market value of a bucket divided by NAV. With bucket * the largest bucket is checked.' },
  leverage: { id: 'leverage', label: 'Leverage', kind: 'x', what: 'Gross exposure divided by NAV.' },
  gross_exposure: { id: 'gross_exposure', label: 'Gross exposure', kind: 'money', what: 'Sum of |market value|, in the base currency.' },
  net_exposure_pct: { id: 'net_exposure_pct', label: 'Net exposure of NAV', kind: 'pct', what: 'Net market value divided by NAV.' },
  top1: { id: 'top1', label: 'Top 1 weight', kind: 'pct', what: 'Largest absolute weight, normalised by gross.' },
  top3: { id: 'top3', label: 'Top 3 weight', kind: 'pct', what: 'Sum of the 3 largest absolute weights.' },
  top5: { id: 'top5', label: 'Top 5 weight', kind: 'pct', what: 'Sum of the 5 largest absolute weights.' },
  top10: { id: 'top10', label: 'Top 10 weight', kind: 'pct', what: 'Sum of the 10 largest absolute weights.' },
  hhi: { id: 'hhi', label: 'HHI', kind: 'ratio', what: 'Sum of squared absolute weights, between 1/n and 1.' },
  effective_n: { id: 'effective_n', label: 'Effective number of positions', kind: 'num', what: '1 / HHI.' },
  sector_hhi: { id: 'sector_hhi', label: 'Sector HHI', kind: 'ratio', what: 'HHI over sector shares of gross exposure.' },
  asset_hhi: { id: 'asset_hhi', label: 'Asset class HHI', kind: 'ratio', what: 'HHI over asset class shares of gross exposure.' },
  drawdown: { id: 'drawdown', label: 'Current drawdown depth', kind: 'pct', what: 'How far the flow-adjusted index is below its running peak, as a positive number.' },
  max_drawdown: { id: 'max_drawdown', label: 'Maximum drawdown depth', kind: 'pct', what: 'The deepest drawdown to date, as a positive number.' },
  coverage_pct: { id: 'coverage_pct', label: 'Price coverage', kind: 'points', what: 'Percentage of positions with a usable price.' },
  var95: { id: 'var95', label: 'Historical VaR 95%', kind: 'pct', what: 'One-day loss not exceeded on 95% of past days (historical, simplified).' },
  var99: { id: 'var99', label: 'Historical VaR 99%', kind: 'pct', what: 'One-day loss not exceeded on 99% of past days (historical, simplified).' },
}

export type Scope = { dim: 'portfolio' } | { dim: Dim; bucket: string }
export interface LimitSpec { metric: Metric; scope: Scope; operator: Operator; threshold: number }

export const isMetric = (s: unknown): s is Metric => typeof s === 'string' && (METRICS as readonly string[]).includes(s)

/** How a value of this metric is shown. */
export function formatValue(metric: Metric, v: number | null | undefined, ccy = ''): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return 'n/a'
  switch (METRIC_DEFS[metric].kind) {
    case 'pct': return `${(v * 100).toFixed(1)}%`
    case 'points': return `${v.toFixed(1)}%`
    case 'ratio': return v.toFixed(3)
    case 'x': return `${v.toFixed(2)}x`
    case 'num': return v.toFixed(2)
    case 'money': return `${ccy ? `${ccy} ` : ''}${Math.round(v).toLocaleString('en-US')}`
  }
}
/** Convert what a person types (15 for 15%) to the stored threshold, and back. */
export const toStored = (metric: Metric, typed: number): number => (METRIC_DEFS[metric].kind === 'pct' ? typed / 100 : typed)
export const toTyped = (metric: Metric, stored: number): number => (METRIC_DEFS[metric].kind === 'pct' ? Number((stored * 100).toPrecision(10)) : stored)

export interface Evaluated { value: number | null; contributors: Contributor[]; scopeLabel: string }

const topPositions = (s: MetricSet, n = 10): Contributor[] => s.positions.slice(0, n).map((p) => ({ key: p.symbol, weight: Math.abs(p.marketValue) / s.nav, share: p.absWeight }))

/** Current value of a limit's metric and the contributors behind it (every metric links to what drives it: SYSTEM_ARCH FR9). */
export function evaluateMetric(spec: LimitSpec, s: MetricSet): Evaluated {
  const whole = 'portfolio'
  switch (spec.metric) {
    case 'max_position_weight': return { value: s.maxPositionWeight, contributors: topPositions(s), scopeLabel: whole }
    case 'bucket_weight': {
      const dim = spec.scope.dim === 'portfolio' ? 'sector' : spec.scope.dim
      const bucketKey = spec.scope.dim === 'portfolio' ? '*' : spec.scope.bucket
      const buckets = s.dims[dim]
      const b = bucketKey === '*' ? buckets[0] : buckets.find((x) => x.key === bucketKey)
      if (!b) return { value: 0, contributors: [], scopeLabel: `${dim}: ${bucketKey}` }
      const members = s.positions
        .filter((p) => (dim === 'asset_class' ? p.assetClass : dim === 'sector' ? p.sector : dim === 'region' ? p.region : dim === 'currency' ? p.currency : p.side) === b.key)
        .slice(0, 10).map((p) => ({ key: p.symbol, weight: Math.abs(p.marketValue) / s.nav, share: b.gross > 0 ? Math.abs(p.marketValue) / b.gross : 0 }))
      return { value: b.weightNav, contributors: members, scopeLabel: `${dim}: ${b.key}` }
    }
    case 'leverage': return { value: s.leverage, contributors: topPositions(s), scopeLabel: whole }
    case 'gross_exposure': return { value: s.gross, contributors: topPositions(s), scopeLabel: whole }
    case 'net_exposure_pct': return { value: s.net / s.nav, contributors: topPositions(s), scopeLabel: whole }
    case 'top1': return { value: s.top1, contributors: topPositions(s, 1), scopeLabel: whole }
    case 'top3': return { value: s.top3, contributors: topPositions(s, 3), scopeLabel: whole }
    case 'top5': return { value: s.top5, contributors: topPositions(s, 5), scopeLabel: whole }
    case 'top10': return { value: s.top10, contributors: topPositions(s, 10), scopeLabel: whole }
    case 'hhi':
    case 'effective_n': {
      const h = s.hhi
      return { value: spec.metric === 'hhi' ? s.hhi : s.effectiveN, contributors: s.positions.slice(0, 10).map((p) => ({ key: p.symbol, weight: Math.abs(p.marketValue) / s.nav, share: h > 0 ? (p.absWeight * p.absWeight) / h : 0 })), scopeLabel: whole }
    }
    case 'sector_hhi': return { value: s.sectorHhi, contributors: s.dims.sector.slice(0, 10).map((b) => ({ key: `sector:${b.key}`, weight: b.weightNav, share: s.sectorHhi > 0 ? (b.share * b.share) / s.sectorHhi : 0 })), scopeLabel: whole }
    case 'asset_hhi': return { value: s.assetHhi, contributors: s.dims.asset_class.slice(0, 10).map((b) => ({ key: `asset_class:${b.key}`, weight: b.weightNav, share: s.assetHhi > 0 ? (b.share * b.share) / s.assetHhi : 0 })), scopeLabel: whole }
    case 'drawdown': return { value: -s.drawdown, contributors: topPositions(s), scopeLabel: whole }
    case 'max_drawdown': return { value: -s.maxDrawdown, contributors: topPositions(s), scopeLabel: whole }
    case 'coverage_pct': return { value: s.coveragePct, contributors: [], scopeLabel: whole }
    case 'var95': return { value: s.var95, contributors: topPositions(s), scopeLabel: whole }
    case 'var99': return { value: s.var99, contributors: topPositions(s), scopeLabel: whole }
  }
}

// ------------------------------------------------------------------------------------------------ rule semantics
// A limit states the rule that must hold ("single position weight <= 15%"). A breach is the rule failing.

export function holds(op: Operator, value: number, threshold: number): boolean {
  switch (op) {
    case '<': return value < threshold
    case '<=': return value <= threshold
    case '>': return value > threshold
    case '>=': return value >= threshold
  }
}
export const breached = (op: Operator, value: number, threshold: number): boolean => !holds(op, value, threshold)

export const HYSTERESIS = 0.05
const isUpper = (op: Operator) => op === '<' || op === '<='

/** Resolve only when the value is back beyond the threshold by 5% of the threshold, so a value hovering at the line does not flap (ADR 005). */
export function cleared(op: Operator, value: number, threshold: number): boolean {
  const eps = HYSTERESIS * Math.abs(threshold)
  return isUpper(op) ? value <= threshold - eps : value >= threshold + eps
}

/** Distance to the threshold on the good side (negative once breached). */
export const headroom = (op: Operator, value: number, threshold: number): number => (isUpper(op) ? threshold - value : value - threshold)

export type LimitStatus = 'ok' | 'near' | 'breach' | 'na'
export function limitStatus(op: Operator, value: number | null, threshold: number): LimitStatus {
  if (value === null || !Number.isFinite(value)) return 'na'
  if (breached(op, value, threshold)) return 'breach'
  return headroom(op, value, threshold) < 0.1 * Math.abs(threshold) ? 'near' : 'ok'
}

/** How far past the threshold, relative to it. */
export function overshoot(op: Operator, value: number, threshold: number): number {
  const d = -headroom(op, value, threshold)
  return threshold === 0 ? Math.max(0, d) : Math.max(0, d / Math.abs(threshold))
}
export const ESCALATE_AT = 0.2

export type LiveStatus = 'OPEN' | 'ACKNOWLEDGED' | null
export type Decision = 'none' | 'open' | 'update' | 'resolve'

/** The alert state machine's decision for one evaluation. A value that is neither breaching nor cleared leaves a live alert as it is. */
export function decide(live: LiveStatus, op: Operator, value: number | null, threshold: number): Decision {
  if (value === null || !Number.isFinite(value)) return 'none'
  if (breached(op, value, threshold)) return live ? 'update' : 'open'
  if (live && cleared(op, value, threshold)) return 'resolve'
  return live ? 'update' : 'none'
}

export const SCOPE_DIMS: Dim[] = DIMS.filter((d) => d !== 'side')

export function bump(sev: Severity): Severity {
  return sev === 'INFO' ? 'WARN' : 'CRITICAL'
}

/** A distance to a threshold in the metric's own unit (percentage points for ratios shown as percentages). */
export function formatHeadroom(metric: Metric, h: number | null | undefined): string {
  if (h === null || h === undefined || !Number.isFinite(h)) return 'n/a'
  const a = Math.abs(h)
  switch (METRIC_DEFS[metric].kind) {
    case 'pct': return `${(a * 100).toFixed(1)} pts`
    case 'points': return `${a.toFixed(1)} pts`
    case 'ratio': return a.toFixed(3)
    case 'x': return `${a.toFixed(2)}x`
    case 'num': return a.toFixed(2)
    case 'money': return Math.round(a).toLocaleString('en-US')
  }
}

export const OP_WORD: Record<Operator, string> = { '<=': 'at most', '<': 'below', '>=': 'at least', '>': 'above' }
