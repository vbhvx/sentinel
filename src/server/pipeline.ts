import { one, tx } from './db'
import type { Tx } from './db'
import { evaluateAlerts } from './alerts'
import { emit } from './events'
import { buildChain, drawdownStats } from '@/risk/drawdown'
import type { ChainRow } from '@/risk/drawdown'
import { inputsHash } from '@/risk/hash'
import { computePositionMetrics, round } from '@/risk/metrics'
import { resolveClassification } from '@/risk/reference'
import type { Classification } from '@/risk/reference'
import { historicalVar } from '@/risk/var'
import { MODEL_VERSION } from '@/risk/types'
import type { MetricSet, PricedHolding } from '@/risk/types'

/** Metrics kept as narrow time series for charts. The same list validates `?metric=` on the series endpoint. */
export const SERIES_METRICS = [
  'nav', 'gross', 'net', 'leverage', 'top1', 'top3', 'top5', 'top10', 'hhi', 'effective_n', 'sector_hhi', 'asset_hhi',
  'max_position_weight', 'drawdown', 'max_drawdown', 'coverage_pct', 'var95', 'var99',
] as const
export type SeriesMetric = (typeof SERIES_METRICS)[number]

interface SnapRow { id: string; portfolio_id: string; workspace_id: string; as_of: string; net_flow: string; cash: string; raw: { positions?: Array<{ symbol: string; asset_class?: string; sector?: string; region?: string }> }; version: number; status: string }
interface HoldRow { symbol: string; quantity: string; price: string | null; price_used: string | null; currency: string; fx_rate: string; market_value: string; stale: boolean; excluded: boolean }

export type ComputeOutcome = 'computed' | 'skipped'

const n = (x: string | null): number | null => (x === null ? null : Number(x))

/**
 * The compute step: classify, measure, extend the NAV chain, persist, evaluate limits, emit events. Idempotent: it is deterministic and every
 * write is an upsert, so a job delivered twice (or after a crash) converges. The portfolio row is locked for the whole step, which serialises
 * the NAV chain per portfolio (SYSTEM_ARCH 6.8, 13.3). A job whose snapshot version is no longer current is skipped (13.2).
 */
export async function computeSnapshot(snapshotId: string, version: number): Promise<ComputeOutcome> {
  const head = await one<{ portfolio_id: string }>('SELECT portfolio_id FROM snapshots WHERE id = $1', [snapshotId])
  if (!head) return 'skipped'
  return tx(async (t) => {
    const pf = await t.one<{ id: string; workspace_id: string; name: string; base_currency: string }>('SELECT id, workspace_id, name, base_currency FROM portfolios WHERE id = $1 FOR UPDATE', [head.portfolio_id])
    if (!pf) return 'skipped'
    const snap = await t.one<SnapRow>('SELECT id, portfolio_id, workspace_id, as_of, net_flow, cash, raw, version, status FROM snapshots WHERE id = $1', [snapshotId])
    if (!snap || snap.version !== version) return 'skipped'
    await t.rows(`UPDATE snapshots SET status = 'computing', updated_at = now() WHERE id = $1`, [snapshotId])

    const rows = await t.rows<HoldRow>('SELECT symbol, quantity, price, price_used, currency, fx_rate, market_value, stale, excluded FROM holdings WHERE snapshot_id = $1 ORDER BY symbol', [snapshotId])
    const overrides = new Map((await t.rows<{ symbol: string; asset_class: string; sector: string; region: string }>('SELECT symbol, asset_class, sector, region FROM classifications WHERE workspace_id = $1', [pf.workspace_id])).map((o) => [o.symbol, { assetClass: o.asset_class, sector: o.sector, region: o.region } as Classification]))
    const refs = new Map((await t.rows<{ symbol: string; asset_class: string; sector: string; region: string }>('SELECT symbol, asset_class, sector, region FROM reference_instruments WHERE symbol = ANY($1)', [rows.map((r) => r.symbol)])).map((o) => [o.symbol, { assetClass: o.asset_class, sector: o.sector, region: o.region } as Classification]))
    const supplied = new Map((snap.raw.positions ?? []).map((p) => [p.symbol.toUpperCase(), { assetClass: p.asset_class, sector: p.sector, region: p.region } as Partial<Classification>]))

    const holdings: PricedHolding[] = rows.map((r) => {
      const c = resolveClassification(supplied.get(r.symbol), overrides.get(r.symbol), refs.get(r.symbol))
      return {
        symbol: r.symbol, quantity: Number(r.quantity), price: n(r.price), priceUsed: n(r.price_used), currency: r.currency, fx: Number(r.fx_rate),
        marketValue: Number(r.market_value), assetClass: c.assetClass, sector: c.sector, region: c.region, stale: r.stale, excluded: r.excluded,
      }
    })
    const cash = Number(snap.cash)
    const pm = computePositionMetrics(holdings, cash) // may throw DomainError (NAV not positive, non-finite)

    // classification written back so holdings pages and drill-downs match the metrics
    for (const h of holdings) await t.rows('UPDATE holdings SET asset_class = $3, sector = $4, region = $5 WHERE snapshot_id = $1 AND symbol = $2', [snapshotId, h.symbol, h.assetClass, h.sector, h.region])

    // NAV chain: upsert this day, then rebuild the whole chain in date order (it is O(T) and keeps out-of-order backfill consistent)
    await t.rows(
      `INSERT INTO nav_series(portfolio_id, as_of, nav, net_flow) VALUES ($1,$2,$3,$4) ON CONFLICT (portfolio_id, as_of) DO UPDATE SET nav = EXCLUDED.nav, net_flow = EXCLUDED.net_flow`,
      [pf.id, snap.as_of, pm.nav, Number(snap.net_flow)],
    )
    const chain = await rebuildChain(t, pf.id)
    const stats = drawdownStats(chain, snap.as_of)
    const upto = chain.filter((r) => r.date <= snap.as_of)
    const returns = upto.slice(1).map((r) => r.ret)
    const v95 = historicalVar(returns, 0.95)
    const v99 = historicalVar(returns, 0.99)
    const set: MetricSet = { ...pm, drawdown: stats.current, maxDrawdown: stats.max, var95: v95.value, var99: v99.value }

    const detail = {
      positions: pm.positions.slice(0, 50).map((p) => ({ ...p, marketValue: round(p.marketValue, 2), weight: round(p.weight), absWeight: round(p.absWeight) })),
      dims: Object.fromEntries(Object.entries(pm.dims).map(([k, b]) => [k, b.slice(0, 30).map((x) => ({ ...x, gross: round(x.gross, 2), net: round(x.net, 2), long: round(x.long, 2), short: round(x.short, 2), weightNav: round(x.weightNav), share: round(x.share) }))])),
      positionCount: pm.positionCount, excludedCount: pm.excludedCount, staleCount: pm.staleCount,
      excluded: holdings.filter((h) => h.excluded).map((h) => h.symbol), stale: holdings.filter((h) => h.stale && !h.excluded).map((h) => h.symbol),
      drawdown: stats, varObservations: v95.observations, varStatus: v95.status,
    }
    const hash = inputsHash({
      model: MODEL_VERSION, cash, netFlow: Number(snap.net_flow),
      holdings: holdings.map((h) => [h.symbol, h.quantity, h.priceUsed, h.fx, h.assetClass, h.sector, h.region, h.stale, h.excluded]),
      chain: upto.map((r) => [r.date, r.nav, r.netFlow]),
    })
    await t.rows(
      `INSERT INTO metrics(snapshot_id, portfolio_id, workspace_id, as_of, nav, gross, net, long_mv, short_mv, leverage, top1, top3, top5, top10, hhi, effective_n, sector_hhi, asset_hhi,
                           max_position_weight, drawdown, max_drawdown, coverage_pct, var95, var99, var_status, model_version, inputs_hash, snapshot_version, detail, computed_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29::jsonb, now())
       ON CONFLICT (snapshot_id) DO UPDATE SET nav = EXCLUDED.nav, gross = EXCLUDED.gross, net = EXCLUDED.net, long_mv = EXCLUDED.long_mv, short_mv = EXCLUDED.short_mv, leverage = EXCLUDED.leverage,
         top1 = EXCLUDED.top1, top3 = EXCLUDED.top3, top5 = EXCLUDED.top5, top10 = EXCLUDED.top10, hhi = EXCLUDED.hhi, effective_n = EXCLUDED.effective_n, sector_hhi = EXCLUDED.sector_hhi,
         asset_hhi = EXCLUDED.asset_hhi, max_position_weight = EXCLUDED.max_position_weight, drawdown = EXCLUDED.drawdown, max_drawdown = EXCLUDED.max_drawdown, coverage_pct = EXCLUDED.coverage_pct,
         var95 = EXCLUDED.var95, var99 = EXCLUDED.var99, var_status = EXCLUDED.var_status, model_version = EXCLUDED.model_version, inputs_hash = EXCLUDED.inputs_hash,
         snapshot_version = EXCLUDED.snapshot_version, detail = EXCLUDED.detail, computed_at = now()`,
      [snapshotId, pf.id, pf.workspace_id, snap.as_of, pm.nav, pm.gross, pm.net, pm.long, pm.short, pm.leverage, pm.top1, pm.top3, pm.top5, pm.top10, pm.hhi, pm.effectiveN, pm.sectorHhi, pm.assetHhi,
       pm.maxPositionWeight, stats.current, stats.max, pm.coveragePct, v95.value, v99.value, v95.status, MODEL_VERSION, hash, version, JSON.stringify(detail)],
    )
    await writeSeries(t, pf.id, snap.as_of, set)
    await refreshLaterDrawdowns(t, pf.id, snap.as_of, chain)

    await t.rows(`UPDATE snapshots SET status = 'ready', error = NULL, updated_at = now() WHERE id = $1`, [snapshotId])

    // Limits are evaluated only on the newest snapshot of the portfolio, so a backfill never alerts about the past.
    const newest = (await t.one<{ d: string }>('SELECT max(as_of) AS d FROM snapshots WHERE portfolio_id = $1', [pf.id]))!.d
    let alertsOpen = 0
    if (snap.as_of >= newest) alertsOpen = await evaluateAlerts(t, { workspaceId: pf.workspace_id, portfolioId: pf.id, portfolioName: pf.name, snapshotId, asOf: snap.as_of, set, currency: pf.base_currency })
    await emit(t, pf.workspace_id, 'metrics.ready', { portfolio_id: pf.id, snapshot_id: snapshotId, as_of: snap.as_of })
    await emit(t, pf.workspace_id, 'risk.computed', {
      portfolio_id: pf.id, snapshot_id: snapshotId, as_of: snap.as_of, nav: round(pm.nav, 2), hhi: round(pm.hhi), effective_n: round(pm.effectiveN), top5: round(pm.top5),
      leverage: round(pm.leverage), drawdown: round(stats.current), max_drawdown: round(stats.max), coverage_pct: round(pm.coveragePct, 2), alerts_open: alertsOpen, model_version: MODEL_VERSION,
    })
    return 'computed'
  })
}

async function rebuildChain(t: Tx, portfolioId: string): Promise<ChainRow[]> {
  const pts = await t.rows<{ as_of: string; nav: number; net_flow: number }>('SELECT as_of, nav, net_flow FROM nav_series WHERE portfolio_id = $1 ORDER BY as_of', [portfolioId])
  const chain = buildChain(pts.map((p) => ({ date: p.as_of, nav: p.nav, netFlow: p.net_flow })))
  await t.rows(
    `UPDATE nav_series s SET twr_return = u.r, idx = u.i, peak_idx = u.p, drawdown = u.d
       FROM unnest($2::date[], $3::float8[], $4::float8[], $5::float8[], $6::float8[]) AS u(dt, r, i, p, d) WHERE s.portfolio_id = $1 AND s.as_of = u.dt`,
    [portfolioId, chain.map((c) => c.date), chain.map((c) => c.ret), chain.map((c) => c.idx), chain.map((c) => c.peak), chain.map((c) => c.dd)],
  )
  return chain
}

async function writeSeries(t: Tx, portfolioId: string, asOf: string, s: MetricSet): Promise<void> {
  const vals: Record<SeriesMetric, number | null> = {
    nav: s.nav, gross: s.gross, net: s.net, leverage: s.leverage, top1: s.top1, top3: s.top3, top5: s.top5, top10: s.top10, hhi: s.hhi, effective_n: s.effectiveN,
    sector_hhi: s.sectorHhi, asset_hhi: s.assetHhi, max_position_weight: s.maxPositionWeight, drawdown: s.drawdown, max_drawdown: s.maxDrawdown, coverage_pct: s.coveragePct, var95: s.var95, var99: s.var99,
  }
  const present = SERIES_METRICS.filter((m) => vals[m] !== null && Number.isFinite(vals[m]!))
  await t.rows(
    `INSERT INTO metric_series(portfolio_id, metric, as_of, value) SELECT $1, u.m, $2, u.v FROM unnest($3::text[], $4::float8[]) AS u(m, v)
       ON CONFLICT (portfolio_id, metric, as_of) DO UPDATE SET value = EXCLUDED.value`,
    [portfolioId, asOf, present, present.map((m) => vals[m]!)],
  )
  const gone = SERIES_METRICS.filter((m) => !present.includes(m))
  if (gone.length) await t.rows('DELETE FROM metric_series WHERE portfolio_id = $1 AND as_of = $2 AND metric = ANY($3)', [portfolioId, asOf, gone])
}

/** A snapshot computed earlier than its predecessors changes every later drawdown; bring those rows and their chart series in line with the chain. */
async function refreshLaterDrawdowns(t: Tx, portfolioId: string, asOf: string, chain: ChainRow[]): Promise<void> {
  const later = await t.rows<{ snapshot_id: string; as_of: string }>('SELECT snapshot_id, as_of FROM metrics WHERE portfolio_id = $1 AND as_of > $2', [portfolioId, asOf])
  if (!later.length) return
  const byDate = new Map(chain.map((c, i) => [c.date, i]))
  const minSoFar: number[] = []
  chain.forEach((c, i) => minSoFar.push(Math.min(c.dd, i ? minSoFar[i - 1]! : 0)))
  for (const m of later) {
    const i = byDate.get(m.as_of)
    if (i === undefined) continue
    await t.rows('UPDATE metrics SET drawdown = $2, max_drawdown = $3 WHERE snapshot_id = $1', [m.snapshot_id, chain[i]!.dd, minSoFar[i]!])
    await t.rows(`INSERT INTO metric_series(portfolio_id, metric, as_of, value) VALUES ($1,'drawdown',$2,$3),($1,'max_drawdown',$2,$4) ON CONFLICT (portfolio_id, metric, as_of) DO UPDATE SET value = EXCLUDED.value`, [portfolioId, m.as_of, chain[i]!.dd, minSoFar[i]!])
  }
}

/** Mark a snapshot failed with a reason a person can read, and queue a notification. A newer version of the snapshot is left alone. */
export async function failSnapshot(snapshotId: string, version: number, reason: string): Promise<void> {
  await tx(async (t) => {
    const s = await t.one<{ workspace_id: string; portfolio_id: string; as_of: string }>(
      `UPDATE snapshots SET status = 'failed', error = $3, updated_at = now() WHERE id = $1 AND version = $2 RETURNING workspace_id, portfolio_id, as_of`,
      [snapshotId, version, reason.slice(0, 500)],
    )
    if (s) await emit(t, s.workspace_id, 'snapshot.failed', { snapshot_id: snapshotId, portfolio_id: s.portfolio_id, as_of: s.as_of, reason: reason.slice(0, 300) })
  })
}

