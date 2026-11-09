import { fxRate } from './reference'
import { DomainError } from './types'
import type { PricedHolding } from './types'

export interface RawPosition {
  symbol: string
  quantity: number
  price?: number | null
  currency?: string
  asset_class?: string
  sector?: string
  region?: string
}

export interface NormaliseCtx {
  base: string
  asOf: string
  allowShort: boolean
  staleLimitDays: number
  /** the most recent earlier price seen for this symbol in this portfolio */
  lastPrice(symbol: string): { price: number; date: string } | null
  maxPositions: number
}

const DAY = 86_400_000
const ageDays = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY)

export interface NormalisedPosition extends PricedHolding { priceDate: string | null; raw: RawPosition }

/**
 * Snapshot normaliser (SYSTEM_ARCH 5.4 and 5.5, B5): validates, merges duplicate symbols, fills a missing price with the last known one while
 * it is within the stale limit (flagged stale) and excludes the position beyond it, converts to the base currency, computes market value.
 * Classification is attached later by the pipeline so overrides apply to recomputation.
 */
export function normalisePositions(input: RawPosition[], ctx: NormaliseCtx): NormalisedPosition[] {
  if (input.length > ctx.maxPositions) throw new DomainError('TOO_MANY_POSITIONS', `A snapshot holds at most ${ctx.maxPositions} positions on this plan; this one has ${input.length}.`)
  const merged = new Map<string, RawPosition>()
  for (const p of input) {
    const symbol = p.symbol.trim().toUpperCase()
    if (!/^[A-Z0-9._-]{1,16}$/.test(symbol)) throw new DomainError('INVALID_SYMBOL', `"${p.symbol}" is not a valid symbol (1 to 16 letters, digits, dot, dash or underscore).`)
    if (!Number.isFinite(p.quantity)) throw new DomainError('NOT_FINITE', `Quantity of ${symbol} is not a finite number.`)
    if (p.price !== undefined && p.price !== null && (!Number.isFinite(p.price) || p.price <= 0)) throw new DomainError('INVALID_PRICE', `Price of ${symbol} must be a positive number.`)
    if (Math.abs(p.quantity) > 1e12 || (p.price ?? 0) > 1e9) throw new DomainError('OUT_OF_RANGE', `${symbol} is outside the accepted size range.`)
    if (p.quantity < 0 && !ctx.allowShort) throw new DomainError('SHORT_NOT_ALLOWED', `${symbol} has a negative quantity, but this portfolio does not allow short positions.`)
    const prev = merged.get(symbol)
    if (!prev) { merged.set(symbol, { ...p, symbol }); continue }
    if (prev.price != null && p.price != null && prev.price !== p.price) throw new DomainError('DUPLICATE_PRICE_MISMATCH', `${symbol} appears twice with different prices.`)
    merged.set(symbol, { ...prev, quantity: prev.quantity + p.quantity, price: prev.price ?? p.price })
  }
  const out: NormalisedPosition[] = []
  for (const p of merged.values()) {
    if (p.quantity === 0) continue
    const currency = (p.currency ?? ctx.base).toUpperCase()
    const fx = fxRate(ctx.base, currency)
    if (fx === null) throw new DomainError('UNKNOWN_CURRENCY', `No exchange rate for ${currency} on ${ctx.asOf}.`)
    let priceUsed: number | null = null
    let priceDate: string | null = null
    let stale = false
    let excluded = false
    if (p.price != null) { priceUsed = p.price; priceDate = ctx.asOf }
    else {
      const last = ctx.lastPrice(p.symbol)
      stale = true
      if (last && ageDays(last.date, ctx.asOf) >= 0 && ageDays(last.date, ctx.asOf) <= ctx.staleLimitDays) { priceUsed = last.price; priceDate = last.date }
      else excluded = true
    }
    const marketValue = excluded || priceUsed === null ? 0 : Number((p.quantity * priceUsed * fx).toFixed(6))
    out.push({
      symbol: p.symbol, quantity: p.quantity, price: p.price ?? null, priceUsed, currency, fx, marketValue,
      assetClass: p.asset_class ?? '', sector: p.sector ?? '', region: p.region ?? '', stale, excluded, priceDate, raw: p,
    })
  }
  return out.sort((a, b) => (a.symbol < b.symbol ? -1 : 1))
}
