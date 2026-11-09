import { absWeights, effectiveN, hhi, topK } from './concentration'
import { byDimension, totals } from './exposure'
import { DIMS, DomainError } from './types'
import type { Bucket, Dim, PositionMetrics, PositionRow, PricedHolding } from './types'

/**
 * Exposure and concentration for one set of positions (pure, no I/O).
 *
 *   NAV = sum of market values + cash        weight w_i = MV_i / NAV        absolute weight a_i = |MV_i| / gross
 *   gross = sum |MV|     net = sum MV         leverage = gross / NAV
 *   HHI = sum a_i^2      effective N = 1 / HHI      top-k = sum of the k largest a_i      sector HHI = HHI over sector gross shares
 *   max position weight = max |MV_i| / NAV   (the quantity a single-position limit watches)
 *
 * Coverage is the share of positions that carry a usable price (fresh or stale within the limit), by count.
 */
export function computePositionMetrics(holdings: PricedHolding[], cash: number): PositionMetrics {
  if (!Number.isFinite(cash)) throw new DomainError('NOT_FINITE', 'Cash is not a finite number.')
  const included = holdings.filter((h) => !h.excluded)
  for (const h of included) if (!Number.isFinite(h.marketValue)) throw new DomainError('NOT_FINITE', `Market value of ${h.symbol} is not finite.`)
  const t = totals(holdings)
  const nav = t.net + cash
  if (!(nav > 0)) throw new DomainError('NAV_NOT_POSITIVE', 'NAV (market value plus cash) must be positive to compute weights.')
  const abs = absWeights(included.map((h) => h.marketValue))
  const shares = abs
  const positions: PositionRow[] = included
    .map((h, i) => ({
      symbol: h.symbol, marketValue: h.marketValue, weight: h.marketValue / nav, absWeight: abs[i]!,
      side: h.marketValue < 0 ? ('Short' as const) : ('Long' as const), assetClass: h.assetClass, sector: h.sector, region: h.region, currency: h.currency, stale: h.stale,
    }))
    .sort((a, b) => b.absWeight - a.absWeight || (a.symbol < b.symbol ? -1 : 1))
  const dims = Object.fromEntries(DIMS.map((d) => [d, byDimension(holdings, d, nav)])) as Record<Dim, Bucket[]>
  const h = hhi(shares)
  const covered = included.length
  return {
    nav, cash, gross: t.gross, net: t.net, long: t.long, short: t.short, leverage: t.gross / nav,
    top1: topK(shares, 1), top3: topK(shares, 3), top5: topK(shares, 5), top10: topK(shares, 10),
    hhi: h, effectiveN: effectiveN(h),
    sectorHhi: hhi(dims.sector.map((b) => b.share)), assetHhi: hhi(dims.asset_class.map((b) => b.share)),
    maxPositionWeight: positions.reduce((m, p) => Math.max(m, Math.abs(p.marketValue) / nav), 0),
    positions, dims, positionCount: holdings.length, excludedCount: holdings.length - covered, staleCount: holdings.filter((x) => x.stale).length,
    coveragePct: holdings.length ? (covered / holdings.length) * 100 : 100,
  }
}

export const round = (x: number, dp = 6): number => (Number.isFinite(x) ? Math.round(x * 10 ** dp) / 10 ** dp : x)
