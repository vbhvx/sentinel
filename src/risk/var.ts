import type { VarResult } from './types'

export const VAR_LOOKBACK = 252
export const VAR_MIN_OBSERVATIONS = 60

/** Linear-interpolated percentile of unsorted values, p in [0, 1] (the same convention as NumPy's default). */
export function percentile(values: number[], p: number): number {
  const s = [...values].sort((a, b) => a - b)
  if (!s.length) return NaN
  const pos = (s.length - 1) * p
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo)
}

/**
 * Historical, non-parametric one-day VaR (ADR 006): the negative of the (1 - level) percentile of the last `lookback` daily returns.
 * Needs at least 60 observations. Flagged "historical, simplified" wherever it is shown.
 */
export function historicalVar(returns: number[], level: 0.95 | 0.99, lookback = VAR_LOOKBACK): VarResult {
  const window = returns.slice(-lookback).filter((r) => Number.isFinite(r))
  if (window.length < VAR_MIN_OBSERVATIONS) return { status: 'insufficient_history', value: null, observations: window.length }
  return { status: 'ok', value: -percentile(window, 1 - level), observations: window.length }
}
