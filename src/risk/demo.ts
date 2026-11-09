import { buildChain, drawdownStats } from './drawdown'
import { computePositionMetrics } from './metrics'
import { gauss, prng } from './prng'
import { addDays, isWeekend } from './sample'
import type { DrawdownStats, MetricSet, PricedHolding } from './types'
import type { ChainRow } from './drawdown'

/**
 * The Explore portfolio: engineered, read-only, computed live by the same engine as everything else. One position (ACME) and one sector
 * (Technology) carry the book, and the NAV path peaks at 140 and falls to exactly 78% of that, a 22% drawdown, before a partial recovery.
 * Fictional instruments, generated numbers.
 */
const W: Array<[string, number, string, string, string]> = [
  ['ACME', 0.38, 'Technology', 'Equity', 'North America'],
  ['NIMBUS', 0.14, 'Technology', 'Equity', 'North America'],
  ['QUARK', 0.08, 'Technology', 'Equity', 'Asia Pacific'],
  ['HELIX', 0.07, 'Healthcare', 'Equity', 'North America'],
  ['BOREAL', 0.06, 'Energy', 'Equity', 'North America'],
  ['KESTREL', 0.05, 'Financials', 'Equity', 'Europe'],
  ['PULSE', 0.04, 'Healthcare', 'Equity', 'Europe'],
  ['FORGE', 0.04, 'Industrials', 'Equity', 'North America'],
  ['MARKET', 0.04, 'Consumer', 'Equity', 'North America'],
  ['GOVT10', 0.05, 'Government', 'Bond', 'North America'],
  ['GOLDX', 0.03, 'Precious Metals', 'Commodity', 'Global'],
]
export const DEMO_END = '2026-06-30'
const DAYS = 300
const PEAK_AT = 200
const TROUGH_AT = 258
const PEAK = 140
export const DEMO_MAX_DRAWDOWN = -0.22

function demoNav(): { date: string; nav: number }[] {
  const rand = prng(22)
  const dates: string[] = []
  for (let d = DEMO_END; dates.length < DAYS; d = addDays(d, -1)) if (!isWeekend(d)) dates.unshift(d)
  const key = (i: number): number => {
    if (i <= PEAK_AT) return 100 + (PEAK - 100) * (i / PEAK_AT)
    if (i <= TROUGH_AT) return PEAK + (PEAK * (1 + DEMO_MAX_DRAWDOWN) - PEAK) * ((i - PEAK_AT) / (TROUGH_AT - PEAK_AT))
    return PEAK * (1 + DEMO_MAX_DRAWDOWN) + (118 - PEAK * (1 + DEMO_MAX_DRAWDOWN)) * ((i - TROUGH_AT) / (DAYS - 1 - TROUGH_AT))
  }
  return dates.map((date, i) => {
    let v = key(i) * (1 + gauss(rand) * 0.004)
    if (i < PEAK_AT) v = Math.min(v, PEAK - 0.3)
    if (i > PEAK_AT && i < TROUGH_AT) v = Math.max(Math.min(v, PEAK - 0.3), PEAK * (1 + DEMO_MAX_DRAWDOWN) + 0.3)
    if (i === PEAK_AT) v = PEAK
    if (i === TROUGH_AT) v = PEAK * (1 + DEMO_MAX_DRAWDOWN)
    if (i > TROUGH_AT) v = Math.max(v, PEAK * (1 + DEMO_MAX_DRAWDOWN) + 0.3)
    return { date, nav: v * 10_000 }
  })
}

export interface DemoPortfolio { name: string; asOf: string; set: MetricSet; chain: ChainRow[]; stats: DrawdownStats; holdings: PricedHolding[] }

let cached: DemoPortfolio | undefined
export function demoPortfolio(): DemoPortfolio {
  if (cached) return cached
  const nav = demoNav()
  const chain = buildChain(nav.map((p) => ({ date: p.date, nav: p.nav, netFlow: 0 })))
  const stats = drawdownStats(chain)
  const last = nav[nav.length - 1]!.nav
  const cash = last * (1 - W.reduce((s, w) => s + w[1], 0))
  const holdings: PricedHolding[] = W.map(([symbol, w, sector, assetClass, region]) => ({
    symbol, quantity: (w * last) / 100, price: 100, priceUsed: 100, currency: 'USD', fx: 1, marketValue: w * last,
    assetClass, sector, region, stale: false, excluded: false,
  }))
  const pm = computePositionMetrics(holdings, cash)
  cached = { name: 'Demo book (fictional)', asOf: DEMO_END, set: { ...pm, drawdown: stats.current, maxDrawdown: stats.max, var95: null, var99: null }, chain, stats, holdings }
  return cached
}

import { evaluateMetric, headroom, limitStatus } from './limits'
import type { LimitSpec, LimitStatus, Severity } from './limits'

export interface DemoLimit { name: string; spec: LimitSpec; severity: Severity }
export const DEMO_LIMITS: DemoLimit[] = [
  { name: 'Single position weight', spec: { metric: 'max_position_weight', scope: { dim: 'portfolio' }, operator: '<=', threshold: 0.15 }, severity: 'CRITICAL' },
  { name: 'Technology sector weight', spec: { metric: 'bucket_weight', scope: { dim: 'sector', bucket: 'Technology' }, operator: '<=', threshold: 0.4 }, severity: 'WARN' },
  { name: 'Top 5 weight', spec: { metric: 'top5', scope: { dim: 'portfolio' }, operator: '<=', threshold: 0.7 }, severity: 'WARN' },
  { name: 'Maximum drawdown depth', spec: { metric: 'max_drawdown', scope: { dim: 'portfolio' }, operator: '<=', threshold: 0.2 }, severity: 'CRITICAL' },
  { name: 'Price coverage', spec: { metric: 'coverage_pct', scope: { dim: 'portfolio' }, operator: '>=', threshold: 90 }, severity: 'INFO' },
]
export interface DemoReading extends DemoLimit { value: number | null; headroom: number | null; status: LimitStatus }
export function demoReadings(): DemoReading[] {
  const d = demoPortfolio()
  return DEMO_LIMITS.map((l) => {
    const v = evaluateMetric(l.spec, d.set).value
    return { ...l, value: v, headroom: v === null ? null : headroom(l.spec.operator, v, l.spec.threshold), status: limitStatus(l.spec.operator, v, l.spec.threshold) }
  })
}
