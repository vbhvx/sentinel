import { computePositionMetrics } from './metrics'
import { DomainError } from './types'
import type { PositionMetrics, PricedHolding } from './types'

export type Trade =
  | { action: 'sell_pct'; symbol: string; pct: number }
  | { action: 'sell'; symbol: string; quantity: number; price?: number }
  | { action: 'buy'; symbol: string; quantity: number; price?: number; currency?: string; fx?: number; sector?: string; asset_class?: string; region?: string }

export interface WhatIfCtx { allowShort: boolean; allowNegativeCash: boolean }

/** Apply hypothetical trades to a copy of the holdings. Nothing is persisted. Proceeds and costs move through cash. */
export function applyTrades(holdings: PricedHolding[], cash: number, trades: Trade[], ctx: WhatIfCtx): { holdings: PricedHolding[]; cash: number } {
  const book = holdings.map((h) => ({ ...h }))
  let c = cash
  for (const t of trades) {
    const symbol = t.symbol.trim().toUpperCase()
    const h = book.find((x) => x.symbol === symbol)
    if (t.action === 'sell_pct') {
      if (!(t.pct > 0 && t.pct <= 100)) throw new DomainError('INVALID_TRADE', 'A percentage sale is between 0 and 100.')
      if (!h || h.excluded || h.priceUsed === null) throw new DomainError('INVALID_TRADE', `${symbol} is not a priced position in this portfolio.`)
      const q = (h.quantity * t.pct) / 100
      const proceeds = q * h.priceUsed * h.fx
      h.quantity -= q
      h.marketValue = h.quantity * h.priceUsed * h.fx
      c += proceeds
      continue
    }
    if (!(t.quantity > 0) || !Number.isFinite(t.quantity)) throw new DomainError('INVALID_TRADE', 'Quantity must be a positive number.')
    if (t.action === 'sell') {
      if (!h || h.excluded || h.priceUsed === null) throw new DomainError('INVALID_TRADE', `${symbol} is not a priced position in this portfolio.`)
      if (t.quantity > h.quantity && !ctx.allowShort) throw new DomainError('INVALID_TRADE', `Selling ${t.quantity} ${symbol} exceeds the ${h.quantity} held, and short positions are not allowed.`)
      const px = t.price ?? h.priceUsed
      h.quantity -= t.quantity
      h.marketValue = h.quantity * h.priceUsed * h.fx
      c += t.quantity * px * h.fx
      continue
    }
    // buy
    const px = t.price ?? h?.priceUsed ?? null
    if (px === null || !(px > 0)) throw new DomainError('INVALID_TRADE', `A price is needed to buy ${symbol}.`)
    const fx = h?.fx ?? t.fx ?? 1
    if (h) {
      h.quantity += t.quantity
      h.priceUsed = h.priceUsed ?? px
      h.marketValue = h.quantity * h.priceUsed * h.fx
    } else {
      book.push({
        symbol, quantity: t.quantity, price: px, priceUsed: px, currency: t.currency ?? 'USD', fx, marketValue: t.quantity * px * fx,
        assetClass: t.asset_class ?? 'Unclassified', sector: t.sector ?? 'Unclassified', region: t.region ?? 'Unclassified', stale: false, excluded: false,
      })
    }
    c -= t.quantity * px * fx
  }
  if (c < -1e-6 && !ctx.allowNegativeCash && c < cash) throw new DomainError('INSUFFICIENT_CASH', 'These trades need more cash than the portfolio holds, and negative cash is not allowed here.')
  const left = book.filter((h) => Math.abs(h.quantity) > 1e-9)
  return { holdings: left, cash: c }
}

export interface WhatIfResult { before: PositionMetrics; after: PositionMetrics }

export function whatIf(holdings: PricedHolding[], cash: number, trades: Trade[], ctx: WhatIfCtx): WhatIfResult {
  const before = computePositionMetrics(holdings, cash)
  const next = applyTrades(holdings, cash, trades, ctx)
  return { before, after: computePositionMetrics(next.holdings, next.cash) }
}
