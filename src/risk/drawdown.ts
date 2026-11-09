import type { DrawdownStats } from './types'

export interface NavPoint { date: string; nav: number; netFlow: number }
export interface ChainRow { date: string; nav: number; netFlow: number; ret: number; idx: number; peak: number; dd: number }

const DAY = 86_400_000
export const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY)

/**
 * Flow-adjusted time-weighted index (ADR 002). `netFlow` is money added to or taken out of the portfolio during the day and is treated as
 * arriving at the start of that day, so the day's return is r_t = NAV_t / (NAV_{t-1} + flow_t) - 1. The index I_t chains those returns from 1,
 * peak_t = max(I_0..I_t) and dd_t = I_t / peak_t - 1. A deposit therefore changes NAV but never the index.
 */
export function buildChain(points: NavPoint[]): ChainRow[] {
  const sorted = [...points].sort((a, b) => (a.date < b.date ? -1 : 1))
  const rows: ChainRow[] = []
  let idx = 1
  let peak = 1
  sorted.forEach((p, i) => {
    let ret = 0
    if (i > 0) {
      const base = sorted[i - 1]!.nav + p.netFlow
      ret = base > 0 ? p.nav / base - 1 : 0
      idx *= 1 + ret
    }
    peak = Math.max(peak, idx)
    rows.push({ date: p.date, nav: p.nav, netFlow: p.netFlow, ret, idx, peak, dd: idx / peak - 1 })
  })
  return rows
}

/** Drawdown statistics over the whole chain (or up to `asOf`). */
export function drawdownStats(chain: ChainRow[], asOf?: string): DrawdownStats {
  const rows = asOf ? chain.filter((r) => r.date <= asOf) : chain
  if (!rows.length) return { current: 0, max: 0, peakDate: null, troughDate: null, recoveryDate: null, daysSincePeak: 0, underwaterDays: 0, window: null }
  const last = rows[rows.length - 1]!
  let maxDd = 0
  let troughI = -1
  rows.forEach((r, i) => { if (r.dd < maxDd) { maxDd = r.dd; troughI = i } })
  // the last date the index sat at its running peak
  let lastPeakI = rows.length - 1
  while (lastPeakI > 0 && rows[lastPeakI]!.dd < 0) lastPeakI--
  const daysSincePeak = last.dd < 0 ? daysBetween(rows[lastPeakI]!.date, last.date) : 0
  if (troughI < 0) return { current: last.dd, max: 0, peakDate: null, troughDate: null, recoveryDate: null, daysSincePeak, underwaterDays: 0, window: null }
  const trough = rows[troughI]!
  // the peak of the maximum drawdown: the latest date before the trough at which the index equalled the running peak
  let pI = troughI
  while (pI > 0 && rows[pI]!.idx < trough.peak - 1e-12) pI--
  let recovery: string | null = null
  for (let i = troughI + 1; i < rows.length; i++) {
    if (rows[i]!.idx >= trough.peak - 1e-12) { recovery = rows[i]!.date; break }
  }
  return {
    current: last.dd,
    max: maxDd,
    peakDate: rows[pI]!.date,
    troughDate: trough.date,
    recoveryDate: recovery,
    daysSincePeak,
    underwaterDays: last.dd < 0 ? daysBetween(rows[lastPeakI]!.date, last.date) : 0,
    window: { from: rows[pI]!.date, to: recovery ?? last.date },
  }
}
