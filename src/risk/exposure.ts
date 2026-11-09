import type { Bucket, Dim, PricedHolding } from './types'

const keyOf = (h: PricedHolding, dim: Dim): string =>
  dim === 'asset_class' ? h.assetClass : dim === 'sector' ? h.sector : dim === 'region' ? h.region : dim === 'currency' ? h.currency : h.marketValue < 0 ? 'Short' : 'Long'

export interface Totals { gross: number; net: number; long: number; short: number }

/** gross = sum |MV|, net = sum MV, long = sum of positive MV, short = sum of |negative MV|. Excluded positions carry no value and are ignored. */
export function totals(holdings: PricedHolding[]): Totals {
  let gross = 0, net = 0, long = 0, short = 0
  for (const h of holdings) {
    if (h.excluded) continue
    gross += Math.abs(h.marketValue)
    net += h.marketValue
    if (h.marketValue >= 0) long += h.marketValue
    else short += -h.marketValue
  }
  return { gross, net, long, short }
}

/** Exposure by one classification dimension, largest gross first. weightNav = gross / NAV, share = gross / total gross. */
export function byDimension(holdings: PricedHolding[], dim: Dim, nav: number): Bucket[] {
  const t = totals(holdings)
  const map = new Map<string, Bucket>()
  for (const h of holdings) {
    if (h.excluded) continue
    const k = keyOf(h, dim)
    const b = map.get(k) ?? { key: k, gross: 0, net: 0, long: 0, short: 0, weightNav: 0, share: 0, count: 0 }
    b.gross += Math.abs(h.marketValue)
    b.net += h.marketValue
    if (h.marketValue >= 0) b.long += h.marketValue
    else b.short += -h.marketValue
    b.count += 1
    map.set(k, b)
  }
  const out = [...map.values()]
  for (const b of out) {
    b.weightNav = nav > 0 ? b.gross / nav : 0
    b.share = t.gross > 0 ? b.gross / t.gross : 0
  }
  return out.sort((a, b) => b.gross - a.gross || (a.key < b.key ? -1 : 1))
}
