import * as fc from 'fast-check'
import { DOCS } from '@/lib/docs'
import { describe, expect, it } from 'vitest'
import { absWeights, effectiveN, hhi, topK } from '@/risk/concentration'
import { buildChain, drawdownStats } from '@/risk/drawdown'
import { computePositionMetrics } from '@/risk/metrics'
import { historicalVar, percentile } from '@/risk/var'
import { demoPortfolio, DEMO_MAX_DRAWDOWN } from '@/risk/demo'
import { squarify } from '@/risk/treemap'
import { DomainError } from '@/risk/types'
import type { PricedHolding } from '@/risk/types'

const H = (symbol: string, mv: number, sector = 'Technology', ccy = 'USD'): PricedHolding => ({
  symbol, quantity: 1, price: mv, priceUsed: mv, currency: ccy, fx: 1, marketValue: mv, assetClass: 'Equity', sector, region: 'North America', stale: false, excluded: false,
})
const nav = (...v: number[]) => v.map((x, i) => ({ date: `2025-01-${String(i + 1).padStart(2, '0')}`, nav: x, netFlow: 0 }))

describe('concentration: hand-computed fixtures', () => {
  it('weights 40/30/20/10 give HHI 0.30 and effective N 3.33', () => {
    const a = absWeights([40, 30, 20, 10])
    expect(hhi(a)).toBeCloseTo(0.3, 12)
    expect(effectiveN(hhi(a))).toBeCloseTo(10 / 3, 12)
    expect(topK(a, 1)).toBeCloseTo(0.4, 12)
    expect(topK(a, 3)).toBeCloseTo(0.9, 12)
  })
  it('five equal positions: HHI 0.2, effective N 5', () => {
    const a = absWeights([1, 1, 1, 1, 1])
    expect(hhi(a)).toBeCloseTo(0.2, 12)
    expect(effectiveN(hhi(a))).toBeCloseTo(5, 12)
  })
  it('long/short: absolute weights are normalised by gross', () => {
    const a = absWeights([60, -40])
    expect(a).toEqual([0.6, 0.4])
  })
  it('handles a book with nothing in it', () => {
    expect(effectiveN(hhi([]))).toBe(0)
    expect(topK([], 5)).toBe(0)
  })
})

describe('position metrics', () => {
  it('computes NAV, gross, net, leverage and weights from market values and cash', () => {
    const m = computePositionMetrics([H('A', 600), H('B', -200), H('C', 400)], 200)
    expect(m.nav).toBe(1000)
    expect(m.gross).toBe(1200)
    expect(m.net).toBe(800)
    expect(m.long).toBe(1000)
    expect(m.short).toBe(200)
    expect(m.leverage).toBeCloseTo(1.2, 12)
    expect(m.maxPositionWeight).toBeCloseTo(0.6, 12)
    expect(m.top1).toBeCloseTo(0.5, 12) // 600 / 1200
    expect(m.positions[0]!.symbol).toBe('A')
    expect(m.dims.side.map((b) => b.key).sort()).toEqual(['Long', 'Short'])
  })
  it('sector HHI is the HHI of sector shares', () => {
    const m = computePositionMetrics([H('A', 50, 'Tech'), H('B', 30, 'Tech'), H('C', 20, 'Energy')], 0)
    expect(m.sectorHhi).toBeCloseTo(0.8 ** 2 + 0.2 ** 2, 12)
  })
  it('excluded positions carry no value and lower coverage', () => {
    const ex = { ...H('X', 0), excluded: true, stale: true, priceUsed: null }
    const m = computePositionMetrics([H('A', 100), H('B', 100), H('C', 100), ex], 0)
    expect(m.coveragePct).toBe(75)
    expect(m.gross).toBe(300)
    expect(m.excludedCount).toBe(1)
  })
  it('refuses a non-positive NAV and non-finite values', () => {
    expect(() => computePositionMetrics([H('A', -100)], 0)).toThrow(DomainError)
    expect(() => computePositionMetrics([H('A', NaN)], 10)).toThrow(/not finite/)
    expect(() => computePositionMetrics([H('A', 10)], Infinity)).toThrow(DomainError)
  })
})

describe('drawdown: hand-computed fixtures', () => {
  it('NAV 100, 120, 90, 110, 130: max drawdown -25%, recovery at the 130 day', () => {
    const chain = buildChain(nav(100, 120, 90, 110, 130))
    const s = drawdownStats(chain)
    expect(s.max).toBeCloseTo(-0.25, 12)
    expect(s.peakDate).toBe('2025-01-02')
    expect(s.troughDate).toBe('2025-01-03')
    expect(s.recoveryDate).toBe('2025-01-05')
    expect(s.current).toBe(0)
    expect(s.window).toEqual({ from: '2025-01-02', to: '2025-01-05' })
  })
  it('while under water: current drawdown, days since peak and an open window', () => {
    const s = drawdownStats(buildChain(nav(100, 120, 90, 110)))
    expect(s.current).toBeCloseTo(110 / 120 - 1, 12)
    expect(s.recoveryDate).toBeNull()
    expect(s.daysSincePeak).toBe(2)
    expect(s.window?.to).toBe('2025-01-04')
  })
  it('a deposit is not a return: flow-adjusted drawdown ignores it', () => {
    const withFlow = [{ date: '2025-01-01', nav: 100, netFlow: 0 }, { date: '2025-01-02', nav: 190, netFlow: 100 }, { date: '2025-01-03', nav: 171, netFlow: 0 }]
    const chain = buildChain(withFlow)
    expect(chain[1]!.ret).toBeCloseTo(-0.05, 12) // 190 / (100 + 100) - 1
    expect(drawdownStats(chain).max).toBeCloseTo(0.95 * (171 / 190) - 1, 12)
  })
  it('an empty or single-point series has no drawdown', () => {
    expect(drawdownStats([]).max).toBe(0)
    expect(drawdownStats(buildChain(nav(100))).current).toBe(0)
  })
})

describe('drawdown: properties', () => {
  const series = fc.array(fc.double({ min: 1, max: 1000, noNaN: true }), { minLength: 2, maxLength: 60 })
  it('drawdown is always in [-1, 0] and the maximum is no shallower than any current value', () => {
    fc.assert(fc.property(series, (v) => {
      const c = buildChain(v.map((x, i) => ({ date: `2025-01-${String((i % 28) + 1).padStart(2, '0')}-${i}`.slice(0, 10), nav: x, netFlow: 0 })).map((p, i) => ({ ...p, date: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10) })))
      const s = drawdownStats(c)
      return c.every((r) => r.dd <= 1e-12 && r.dd >= -1) && s.max <= s.current + 1e-12 && s.max >= -1
    }))
  })
  it('the chained return is invariant to external deposits', () => {
    fc.assert(fc.property(fc.double({ min: 10, max: 1000, noNaN: true }), fc.double({ min: -0.5, max: 0.5, noNaN: true }), fc.double({ min: 0, max: 500, noNaN: true }), (n0, r, flow) => {
      const nav1 = (n0 + flow) * (1 + r)
      const c = buildChain([{ date: '2025-01-01', nav: n0, netFlow: 0 }, { date: '2025-01-02', nav: nav1, netFlow: flow }])
      return Math.abs(c[1]!.ret - r) < 1e-9
    }))
  })
})

describe('concentration: properties', () => {
  const mvs = fc.array(fc.double({ min: 0.01, max: 1e6, noNaN: true }), { minLength: 1, maxLength: 40 })
  it('HHI is in [1/n, 1], weights sum to 1, effective N is in [1, n]', () => {
    fc.assert(fc.property(mvs, (v) => {
      const a = absWeights(v)
      const h = hhi(a)
      return Math.abs(a.reduce((s, x) => s + x, 0) - 1) < 1e-9 && h >= 1 / v.length - 1e-12 && h <= 1 + 1e-12 && effectiveN(h) <= v.length + 1e-9 && effectiveN(h) >= 1 - 1e-9
    }))
  })
  it('equal weights give exactly 1/n', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 100 }), fc.double({ min: 1, max: 1e5, noNaN: true }), (n, x) => Math.abs(hhi(absWeights(Array(n).fill(x))) - 1 / n) < 1e-12))
  })
  it('scaling every position leaves weights and HHI unchanged; permuting leaves metrics unchanged', () => {
    fc.assert(fc.property(mvs, fc.double({ min: 0.5, max: 100, noNaN: true }), (v, k) => {
      const a = hhi(absWeights(v))
      const b = hhi(absWeights(v.map((x) => x * k)))
      const c = hhi(absWeights([...v].reverse()))
      return Math.abs(a - b) < 1e-9 && Math.abs(a - c) < 1e-9
    }))
  })
  it('permuting holdings leaves portfolio metrics unchanged', () => {
    fc.assert(fc.property(mvs, (v) => {
      const hs = v.map((x, i) => H(`S${i}`, x, i % 2 ? 'A' : 'B'))
      const m1 = computePositionMetrics(hs, 1)
      const m2 = computePositionMetrics([...hs].reverse(), 1)
      return Math.abs(m1.hhi - m2.hhi) < 1e-9 && Math.abs(m1.sectorHhi - m2.sectorHhi) < 1e-9 && Math.abs(m1.top5 - m2.top5) < 1e-9
    }))
  })
})

describe('historical VaR', () => {
  it('percentile interpolates linearly like NumPy', () => {
    expect(percentile([1, 2, 3, 4, 5], 0.5)).toBe(3)
    expect(percentile([1, 2, 3, 4], 0.25)).toBeCloseTo(1.75, 12)
    expect(percentile([10, 20], 0)).toBe(10)
  })
  it('needs at least 60 observations', () => {
    const r = Array.from({ length: 59 }, (_, i) => (i % 7) / 100 - 0.03)
    expect(historicalVar(r, 0.95).status).toBe('insufficient_history')
    expect(historicalVar([...r, 0.01], 0.95).status).toBe('ok')
  })
  it('is the negative 5th percentile: 100 returns from -0.099 to 0, step 0.001', () => {
    const r = Array.from({ length: 100 }, (_, i) => (i - 99) / 1000)
    const v = historicalVar(r, 0.95)
    expect(v.value).toBeCloseTo(0.099 - 0.05 * 99 / 1000 + 0, 3) // -(sorted[4.95]) = 0.099 - 0.00495
    expect(historicalVar(r, 0.99).value!).toBeGreaterThan(v.value!)
  })
  it('uses only the last 252 observations', () => {
    const old = Array(300).fill(-0.2)
    const recent = Array.from({ length: 252 }, (_, i) => (i % 10) / 1000)
    expect(historicalVar([...old, ...recent], 0.95).value!).toBeLessThan(0.01)
  })
})

describe('the Explore demo portfolio', () => {
  const d = demoPortfolio()
  it('has the engineered 22% drawdown, to the decimal', () => {
    expect(d.stats.max).toBeCloseTo(DEMO_MAX_DRAWDOWN, 9)
    expect(d.stats.peakDate).not.toBeNull()
    expect(d.stats.window).not.toBeNull()
  })
  it('has the engineered concentration problem', () => {
    expect(d.set.maxPositionWeight).toBeGreaterThan(0.35)
    expect(d.set.dims.sector[0]!.key).toBe('Technology')
    expect(d.set.dims.sector[0]!.share).toBeGreaterThan(0.55)
    expect(d.set.effectiveN).toBeLessThan(6)
  })
})

describe('treemap', () => {
  it('fills the box and keeps areas proportional', () => {
    const items = [{ key: 'a', value: 6 }, { key: 'b', value: 3 }, { key: 'c', value: 2 }, { key: 'd', value: 1 }]
    const rects = squarify(items, 100, 60)
    const area = rects.reduce((s, r) => s + r.w * r.h, 0)
    expect(area).toBeCloseTo(6000, 6)
    for (const r of rects) expect(r.w * r.h).toBeCloseTo((r.item.value / 12) * 6000, 6)
    for (const r of rects) { expect(r.x).toBeGreaterThanOrEqual(-1e-9); expect(r.x + r.w).toBeLessThanOrEqual(100 + 1e-9); expect(r.y + r.h).toBeLessThanOrEqual(60 + 1e-9) }
  })
  it('ignores zero values and survives an empty list', () => {
    expect(squarify([], 10, 10)).toEqual([])
    expect(squarify([{ key: 'a', value: 0 }], 10, 10)).toEqual([])
  })
})

describe('the documented examples are the tested fixtures', () => {
  const docs = JSON.stringify(DOCS.find((d) => d.slug === 'metrics')!.blocks)
  it('the metric definitions page quotes the numbers these tests compute', () => {
    for (const quoted of ['HHI = 0.16 + 0.09 + 0.04 + 0.01 = 0.30', 'effective N = 3.33', 'top 1 = 0.40, top 3 = 0.90', '100, 120, 90, 110, 130', '-25%', '190 / (100 + 100) - 1 = -5%', 'HHI = 0.20, effective N = 5']) expect(docs, quoted).toContain(quoted)
  })
  it('and those numbers are right', () => {
    const w = absWeights([40, 30, 20, 10])
    expect(0.4 ** 2 + 0.3 ** 2 + 0.2 ** 2 + 0.1 ** 2).toBeCloseTo(hhi(w), 12)
    expect(1 / 0.3).toBeCloseTo(3.3333, 4)
    expect(drawdownStats(buildChain(nav(100, 120, 90, 110, 130))).max).toBeCloseTo(-0.25, 12)
  })
})
