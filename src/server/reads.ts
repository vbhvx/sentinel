import { one, query } from './db'
import { AppError } from './errors'
import { SERIES_METRICS } from './pipeline'
import type { SeriesMetric } from './pipeline'
import type { Dim, MetricSet, PositionRow, Bucket } from '@/risk/types'
import { DIMS } from '@/risk/types'

export interface MetricsRow {
  snapshot_id: string
  portfolio_id: string
  as_of: string
  nav: number
  gross: number
  net: number
  long_mv: number
  short_mv: number
  leverage: number
  top1: number
  top3: number
  top5: number
  top10: number
  hhi: number
  effective_n: number
  sector_hhi: number
  asset_hhi: number
  max_position_weight: number
  drawdown: number
  max_drawdown: number
  coverage_pct: number
  var95: number | null
  var99: number | null
  var_status: string
  model_version: string
  inputs_hash: string
  snapshot_version: number
  detail: {
    positions: PositionRow[]
    dims: Record<Dim, Bucket[]>
    positionCount: number
    excludedCount: number
    staleCount: number
    excluded: string[]
    stale: string[]
    drawdown: import('@/risk/types').DrawdownStats
    varObservations: number
    varStatus: string
  }
  computed_at: Date
}

export interface SnapshotRow { id: string; portfolio_id: string; as_of: string; source: string; net_flow: string; cash: string; version: number; status: string; error: string | null; created_at: Date; updated_at: Date; created_by: string }

/** The newest snapshot of a portfolio, whatever its state. */
export const newestSnapshot = (portfolioId: string) =>
  one<SnapshotRow>('SELECT id, portfolio_id, as_of, source, net_flow, cash, version, status, error, created_at, updated_at, created_by FROM snapshots WHERE portfolio_id = $1 ORDER BY as_of DESC LIMIT 1', [portfolioId])

/** Metrics of the newest computed snapshot at or before `asOf` (default: now). */
export const metricsAt = (portfolioId: string, asOf?: string) =>
  one<MetricsRow>('SELECT * FROM metrics WHERE portfolio_id = $1 AND ($2::date IS NULL OR as_of <= $2::date) ORDER BY as_of DESC LIMIT 1', [portfolioId, asOf ?? null])

export function toMetricSet(m: MetricsRow): MetricSet {
  const dims = Object.fromEntries(DIMS.map((d) => [d, m.detail.dims[d] ?? []])) as Record<Dim, Bucket[]>
  return {
    nav: m.nav, cash: m.nav - m.net, gross: m.gross, net: m.net, long: m.long_mv, short: m.short_mv, leverage: m.leverage, top1: m.top1, top3: m.top3, top5: m.top5, top10: m.top10,
    hhi: m.hhi, effectiveN: m.effective_n, sectorHhi: m.sector_hhi, assetHhi: m.asset_hhi, maxPositionWeight: m.max_position_weight, positions: m.detail.positions, dims,
    positionCount: m.detail.positionCount, excludedCount: m.detail.excludedCount, staleCount: m.detail.staleCount, coveragePct: m.coverage_pct,
    drawdown: m.drawdown, maxDrawdown: m.max_drawdown, var95: m.var95, var99: m.var99,
  }
}

export const isSeriesMetric = (s: string): s is SeriesMetric => (SERIES_METRICS as readonly string[]).includes(s)

export interface SeriesPoint { as_of: string; value: number }
export const MAX_POINTS = 5000

/**
 * Min/max bucketing: when a range holds more points than the cap, each bucket keeps its lowest and highest point, so peaks and troughs
 * survive downsampling (SYSTEM_ARCH 6.10).
 */
export function downsample(points: SeriesPoint[], max = MAX_POINTS): SeriesPoint[] {
  if (points.length <= max) return points
  const buckets = Math.floor(max / 2)
  const size = points.length / buckets
  const out: SeriesPoint[] = []
  for (let b = 0; b < buckets; b++) {
    const slice = points.slice(Math.floor(b * size), Math.floor((b + 1) * size))
    if (!slice.length) continue
    let lo = slice[0]!, hi = slice[0]!
    for (const p of slice) { if (p.value < lo.value) lo = p; if (p.value > hi.value) hi = p }
    out.push(...(lo.as_of <= hi.as_of ? [lo, hi] : [hi, lo]).filter((p, i, a) => i === 0 || p !== a[0]))
  }
  return out
}

const isoWeek = (d: string): string => {
  const t = new Date(`${d}T00:00:00Z`)
  const day = (t.getUTCDay() + 6) % 7
  t.setUTCDate(t.getUTCDate() - day + 3)
  const y = t.getUTCFullYear()
  const w = Math.round((t.getTime() - Date.UTC(y, 0, 4)) / 604_800_000 + 1)
  return `${y}-${w}`
}

export async function series(portfolioId: string, metric: string, o: { from?: string; to?: string; resolution?: 'raw' | 'daily' | 'weekly' } = {}): Promise<SeriesPoint[]> {
  if (!isSeriesMetric(metric)) throw new AppError('UNKNOWN_METRIC', `Unknown metric "${metric}". Known: ${SERIES_METRICS.join(', ')}.`)
  const rows = await query<SeriesPoint>(
    'SELECT as_of, value FROM metric_series WHERE portfolio_id = $1 AND metric = $2 AND ($3::date IS NULL OR as_of >= $3) AND ($4::date IS NULL OR as_of <= $4) ORDER BY as_of',
    [portfolioId, metric, o.from ?? null, o.to ?? null],
  )
  const pts = o.resolution === 'weekly' ? [...new Map(rows.map((r) => [isoWeek(r.as_of), r])).values()] : rows
  return downsample(pts)
}

export interface NavPoint { as_of: string; nav: number; twr_return: number; idx: number; peak_idx: number; drawdown: number; net_flow: number }
export const navSeries = (portfolioId: string, from?: string, to?: string) =>
  query<NavPoint>(
    'SELECT as_of, nav, twr_return, idx, peak_idx, drawdown, net_flow FROM nav_series WHERE portfolio_id = $1 AND ($2::date IS NULL OR as_of >= $2) AND ($3::date IS NULL OR as_of <= $3) ORDER BY as_of',
    [portfolioId, from ?? null, to ?? null],
  )

export interface HoldingRow { symbol: string; quantity: string; price: string | null; price_used: string | null; price_date: string | null; currency: string; fx_rate: string; market_value: string; asset_class: string; sector: string; region: string; stale: boolean; excluded: boolean }
export const holdingsOf = (snapshotId: string) =>
  query<HoldingRow>('SELECT symbol, quantity, price, price_used, price_date, currency, fx_rate, market_value, asset_class, sector, region, stale, excluded FROM holdings WHERE snapshot_id = $1 ORDER BY abs(market_value) DESC, symbol', [snapshotId])

export const listSnapshots = (portfolioId: string, from?: string, to?: string, limit = 500) =>
  query<SnapshotRow & { nav: number | null; hhi: number | null; positions: number }>(
    `SELECT s.id, s.portfolio_id, s.as_of, s.source, s.net_flow, s.cash, s.version, s.status, s.error, s.created_at, s.updated_at, s.created_by, m.nav, m.hhi,
            (SELECT count(*)::int FROM holdings h WHERE h.snapshot_id = s.id) AS positions
       FROM snapshots s LEFT JOIN metrics m ON m.snapshot_id = s.id
      WHERE s.portfolio_id = $1 AND ($2::date IS NULL OR s.as_of >= $2) AND ($3::date IS NULL OR s.as_of <= $3) ORDER BY s.as_of DESC LIMIT $4`,
    [portfolioId, from ?? null, to ?? null, limit],
  )

/** The window a trend chart shows: 1M, 3M, 1Y or everything, counted back from the newest data point. */
export function windowFrom(w: string | undefined, newest: string | undefined): string | undefined {
  if (!newest || !w || w === 'all') return undefined
  const days = w === '1m' ? 31 : w === '3m' ? 92 : w === '1y' ? 366 : undefined
  return days ? new Date(Date.parse(`${newest}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10) : undefined
}
