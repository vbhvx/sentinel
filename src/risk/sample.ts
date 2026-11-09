import { gauss, prng } from './prng'
import { toCsv } from './csv'

/** Sample data for learning the product. Fictional instruments, generated prices, virtual funds. */
export interface SamplePosition { symbol: string; weight: number; price: number; sector: string; assetClass: string; region: string }

const BASE: SamplePosition[] = [
  { symbol: 'ACME', weight: 0.14, price: 100, sector: 'Technology', assetClass: 'Equity', region: 'North America' },
  { symbol: 'NIMBUS', weight: 0.10, price: 64.2, sector: 'Technology', assetClass: 'Equity', region: 'North America' },
  { symbol: 'QUARK', weight: 0.08, price: 212.5, sector: 'Technology', assetClass: 'Equity', region: 'Asia Pacific' },
  { symbol: 'HELIX', weight: 0.09, price: 48.3, sector: 'Healthcare', assetClass: 'Equity', region: 'North America' },
  { symbol: 'PULSE', weight: 0.07, price: 91.1, sector: 'Healthcare', assetClass: 'Equity', region: 'Europe' },
  { symbol: 'BOREAL', weight: 0.08, price: 37.8, sector: 'Energy', assetClass: 'Equity', region: 'North America' },
  { symbol: 'KESTREL', weight: 0.08, price: 15.4, sector: 'Financials', assetClass: 'Equity', region: 'Europe' },
  { symbol: 'MERIDIAN', weight: 0.07, price: 128.9, sector: 'Financials', assetClass: 'Equity', region: 'North America' },
  { symbol: 'FORGE', weight: 0.07, price: 72.6, sector: 'Industrials', assetClass: 'Equity', region: 'North America' },
  { symbol: 'MARKET', weight: 0.06, price: 55.0, sector: 'Consumer', assetClass: 'Equity', region: 'North America' },
  { symbol: 'GOVT10', weight: 0.09, price: 98.4, sector: 'Government', assetClass: 'Bond', region: 'North America' },
  { symbol: 'GOLDX', weight: 0.03, price: 181.7, sector: 'Precious Metals', assetClass: 'Commodity', region: 'Global' },
]
const NAV0 = 1_000_000
const CASH0 = NAV0 * (1 - BASE.reduce((s, p) => s + p.weight, 0))

export interface SampleSnapshot { cash: number; net_flow: number; positions: { symbol: string; quantity: number; price: number; currency: string; sector: string; asset_class: string; region: string }[] }

const qtyOf = (p: SamplePosition) => Math.round((p.weight * NAV0) / p.price)
const row = (p: SamplePosition, quantity: number, price: number) => ({ symbol: p.symbol, quantity, price: Number(price.toFixed(2)), currency: 'USD', sector: p.sector, asset_class: p.assetClass, region: p.region })

/** Day 1: ACME at 14% of NAV, no limit breached by a 15% single-position rule. */
export function sampleDay1(): SampleSnapshot {
  return { cash: Number(CASH0.toFixed(2)), net_flow: 0, positions: BASE.map((p) => row(p, qtyOf(p), p.price)) }
}

/** Day 2: ACME has run and now carries 19% of NAV (the breach in journey 3). Everything else is flat. */
export function sampleDay2(): SampleSnapshot {
  const others = BASE.filter((p) => p.symbol !== 'ACME').reduce((s, p) => s + qtyOf(p) * p.price, 0) + CASH0
  const acmeQty = qtyOf(BASE[0]!)
  const acmeMv = (0.19 / 0.81) * others
  return { cash: Number(CASH0.toFixed(2)), net_flow: 0, positions: BASE.map((p) => (p.symbol === 'ACME' ? row(p, acmeQty, acmeMv / acmeQty) : row(p, qtyOf(p), p.price))) }
}

export const snapshotCsv = (s: SampleSnapshot): string =>
  toCsv(['symbol', 'quantity', 'price', 'currency', 'asset_class', 'sector', 'region'], s.positions.map((p) => [p.symbol, p.quantity, p.price, p.currency, p.asset_class, p.sector, p.region]))

export const addDays = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
export const isoToday = (): string => new Date().toISOString().slice(0, 10)
export function isWeekend(iso: string): boolean { const d = new Date(`${iso}T00:00:00Z`).getUTCDay(); return d === 0 || d === 6 }

/**
 * Generated daily history for the sample portfolio: fixed quantities, seeded prices with a common market factor and a mid-period shock,
 * and one deposit of 50,000 so the flow-adjusted drawdown has something to correct for. Business days only, ending at `end`.
 */
export function sampleHistory(end: string, days = 150, seed = 63): Array<{ as_of: string; snapshot: SampleSnapshot }> {
  const rand = prng(seed)
  const dates: string[] = []
  for (let d = end, n = 0; n < days; d = addDays(d, -1)) { if (!isWeekend(d)) { dates.unshift(d); n++ } }
  // Generate each symbol's price path, then bridge it so the last day closes at the base price: the next-day sample (ACME at 19%) then continues the
  // same book instead of jumping from a different level, and the flow-adjusted drawdown stays a property of the generated shock, not of the seam.
  const paths = BASE.map((p) => [p.price * 0.9])
  dates.forEach((_d, i) => {
    const shock = i > days * 0.45 && i < days * 0.62 ? -0.011 : i >= days * 0.62 && i < days * 0.75 ? 0.006 : 0.0004
    const market = gauss(rand) * 0.007 + shock
    BASE.forEach((p, k) => {
      const beta = p.assetClass === 'Equity' ? 1 + (p.sector === 'Technology' ? 0.5 : 0) : p.assetClass === 'Bond' ? 0.1 : 0.3
      paths[k]!.push(Math.max(1, paths[k]![paths[k]!.length - 1]! * (1 + beta * market + gauss(rand) * 0.006)))
    })
  })
  const qty = BASE.map(qtyOf)
  const out: Array<{ as_of: string; snapshot: SampleSnapshot }> = []
  let cash = CASH0
  dates.forEach((date, i) => {
    const px = BASE.map((p, k) => { const path = paths[k]!; return path[i + 1]! * Math.pow(p.price / path[dates.length]!, (i + 1) / dates.length) })
    let flow = 0
    if (i === Math.floor(days * 0.3)) { flow = 50_000; cash += flow }
    out.push({ as_of: date, snapshot: { cash: Number(cash.toFixed(2)), net_flow: flow, positions: BASE.map((p, k) => row(p, qty[k]!, px[k]!)) } })
  })
  return out
}

export const todayDate = isoToday
