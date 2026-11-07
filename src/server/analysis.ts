import { z } from 'zod'
import { AppError } from './errors'
import { query } from './db'
import { listPortfolios, loadPortfolio } from './portfolios'
import { assertScope } from './principal'
import type { Principal } from './principal'
import { take } from './ratelimit'
import { holdingsOf, metricsAt, toMetricSet } from './reads'
import { limitReadings } from './limits'
import { breached, evaluateMetric } from '@/risk/limits'
import type { LimitSpec } from '@/risk/limits'
import { toCsv } from '@/risk/csv'
import { round } from '@/risk/metrics'
import { applyTrades } from '@/risk/whatif'
import type { Trade } from '@/risk/whatif'
import { computePositionMetrics } from '@/risk/metrics'
import { DomainError } from '@/risk/types'
import type { MetricSet, PricedHolding } from '@/risk/types'

export const tradeSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('sell_pct'), symbol: z.string().trim().min(1).max(16), pct: z.number().gt(0).lte(100) }).strict(),
  z.object({ action: z.literal('sell'), symbol: z.string().trim().min(1).max(16), quantity: z.number().positive().finite(), price: z.number().positive().finite().optional() }).strict(),
  z.object({ action: z.literal('buy'), symbol: z.string().trim().min(1).max(16), quantity: z.number().positive().finite(), price: z.number().positive().finite().optional(), currency: z.string().length(3).optional(), sector: z.string().max(40).optional(), asset_class: z.string().max(40).optional(), region: z.string().max(40).optional() }).strict(),
])
const bodySchema = z.object({ trades: z.array(tradeSchema).min(1).max(20) }).strict()

/** A snapshot's holdings as the metric engine sees them. */
export async function pricedHoldings(snapshotId: string): Promise<PricedHolding[]> {
  return (await holdingsOf(snapshotId)).map((h) => ({
    symbol: h.symbol, quantity: Number(h.quantity), price: h.price === null ? null : Number(h.price), priceUsed: h.price_used === null ? null : Number(h.price_used), currency: h.currency, fx: Number(h.fx_rate),
    marketValue: Number(h.market_value), assetClass: h.asset_class, sector: h.sector, region: h.region, stale: h.stale, excluded: h.excluded,
  }))
}

const KEYS = ['nav', 'gross', 'net', 'leverage', 'top1', 'top3', 'top5', 'top10', 'hhi', 'effectiveN', 'sectorHhi', 'assetHhi', 'maxPositionWeight'] as const

/**
 * What-if (SYSTEM_ARCH 8.7): apply hypothetical trades to the newest snapshot in memory and return before/after metrics and which limits
 * would breach. Nothing is persisted. Six calls a minute per principal, because it is the one on-demand computation.
 */
export async function whatIfPortfolio(p: Principal, portfolioId: string, body: unknown) {
  if (p.type === 'api_key') assertScope(p, 'risk:read')
  const rl = take(`whatif:${p.type}:${p.id}`, 6 / 60, 6)
  if (!rl.ok) throw new AppError('RATE_LIMITED', 'What-if is limited to 6 runs a minute.', { retry_after: rl.retryAfterSec })
  const pf = await loadPortfolio(p, portfolioId)
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) throw new AppError('BAD_REQUEST', `${parsed.error.issues[0]!.path.join('.') || 'body'}: ${parsed.error.issues[0]!.message}`)
  const m = await metricsAt(portfolioId)
  if (!m) throw new AppError('NO_SNAPSHOT', 'This portfolio has no computed snapshot yet.')
  const holdings = await pricedHoldings(m.snapshot_id)
  const before = toMetricSet(m)
  let after: MetricSet
  try {
    const next = applyTrades(holdings, before.cash, parsed.data.trades as Trade[], { allowShort: pf.allow_short, allowNegativeCash: pf.cash_policy === 'allow_negative' })
    after = { ...computePositionMetrics(next.holdings, next.cash), drawdown: before.drawdown, maxDrawdown: before.maxDrawdown, var95: before.var95, var99: before.var99 }
  } catch (e) {
    if (e instanceof DomainError) throw new AppError('UNPROCESSABLE', e.message, { reason: e.code })
    throw e
  }
  const limits = await limitReadings(p, portfolioId)
  const checks = limits.filter((l) => l.enabled).map((l) => {
    const spec: LimitSpec = { metric: l.metric, scope: l.scope, operator: l.operator, threshold: Number(l.threshold) }
    const b = evaluateMetric(spec, before).value
    const a = evaluateMetric(spec, after).value
    const was = b !== null && breached(spec.operator, b, spec.threshold)
    const will = a !== null && breached(spec.operator, a, spec.threshold)
    return { limit_id: l.id, name: l.name, metric: l.metric, operator: l.operator, threshold: spec.threshold, before: b, after: a, breaches_before: was, would_breach: will, newly_breached: will && !was }
  })
  const pick = (s: MetricSet) => Object.fromEntries(KEYS.map((k) => [k, round(s[k] as number)]))
  return { as_of: m.as_of, persisted: false, before: pick(before), after: pick(after), limits: checks, would_breach: checks.filter((c) => c.would_breach).map((c) => c.limit_id) }
}

export interface DashboardRow { id: string; name: string; base_currency: string; as_of: string | null; nav: number | null; status: string | null; open_alerts: number; worst: 'INFO' | 'WARN' | 'CRITICAL' | null; snapshots: number }

/** The dashboard's portfolio table: NAV, worst open severity and open alerts per portfolio. */
export async function portfolioSummaries(workspaceId: string, ids: string[]): Promise<DashboardRow[]> {
  if (!ids.length) return []
  return query<DashboardRow>(
    `SELECT p.id, p.name, p.base_currency, m.as_of, m.nav, s.status,
            COALESCE(a.n, 0)::int AS open_alerts, a.worst, COALESCE(c.n, 0)::int AS snapshots
       FROM portfolios p
       LEFT JOIN LATERAL (SELECT * FROM metrics WHERE portfolio_id = p.id ORDER BY as_of DESC LIMIT 1) m ON true
       LEFT JOIN LATERAL (SELECT status FROM snapshots WHERE portfolio_id = p.id ORDER BY as_of DESC LIMIT 1) s ON true
       LEFT JOIN LATERAL (SELECT count(*) AS n, (ARRAY['INFO','WARN','CRITICAL'])[max(CASE severity WHEN 'INFO' THEN 1 WHEN 'WARN' THEN 2 ELSE 3 END)] AS worst
                            FROM alerts WHERE portfolio_id = p.id AND status IN ('OPEN','ACKNOWLEDGED')) a ON true
       LEFT JOIN LATERAL (SELECT count(*) AS n FROM snapshots WHERE portfolio_id = p.id) c ON true
      WHERE p.workspace_id = $1 AND p.id = ANY($2) ORDER BY p.created_at`,
    [workspaceId, ids],
  )
}

/** Metrics export as CSV. Cells are neutralised against spreadsheet formula injection. */
export async function exportMetricsCsv(p: Principal, portfolioId?: string): Promise<{ filename: string; csv: string }> {
  if (portfolioId) await loadPortfolio(p, portfolioId, 'view', { allowArchived: true })
  const ids = portfolioId ? [portfolioId] : [...(await listPortfolios(p)), ...(await listPortfolios(p, { archived: true }))].map((x) => x.id)
  const rows = await query<Record<string, unknown>>(
    `SELECT p.name AS portfolio, m.as_of, m.nav, m.gross, m.net, m.leverage, m.top1, m.top3, m.top5, m.top10, m.hhi, m.effective_n, m.sector_hhi, m.asset_hhi, m.drawdown, m.max_drawdown, m.coverage_pct, m.var95, m.var99, m.model_version, m.inputs_hash
       FROM metrics m JOIN portfolios p ON p.id = m.portfolio_id WHERE m.workspace_id = $1 AND m.portfolio_id = ANY($2) ORDER BY p.name, m.as_of`,
    [p.workspaceId, ids],
  )
  const header = ['portfolio', 'as_of', 'nav', 'gross', 'net', 'leverage', 'top1', 'top3', 'top5', 'top10', 'hhi', 'effective_n', 'sector_hhi', 'asset_hhi', 'drawdown', 'max_drawdown', 'coverage_pct', 'var95', 'var99', 'model_version', 'inputs_hash']
  return { filename: `sentinel-metrics-${new Date().toISOString().slice(0, 10)}.csv`, csv: toCsv(header, rows.map((r) => header.map((h) => r[h]))) }
}

