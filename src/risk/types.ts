/** Metric definitions are versioned. Changing any formula bumps this, and old values stay comparable (SYSTEM_ARCH 7.10). */
export const MODEL_VERSION = 'risk-1.0.0'

export type Dim = 'asset_class' | 'sector' | 'region' | 'currency' | 'side'
export const DIMS: Dim[] = ['asset_class', 'sector', 'region', 'currency', 'side']
export const DIM_LABEL: Record<Dim, string> = { asset_class: 'Asset class', sector: 'Sector', region: 'Region', currency: 'Currency', side: 'Long / short' }

/** A position after normalisation: prices resolved, converted to the base currency, classified. Excluded positions carry no market value. */
export interface PricedHolding {
  symbol: string
  quantity: number
  price: number | null
  priceUsed: number | null
  currency: string
  fx: number
  marketValue: number
  assetClass: string
  sector: string
  region: string
  stale: boolean
  excluded: boolean
}

export interface Bucket {
  key: string
  gross: number
  net: number
  long: number
  short: number
  /** gross / NAV */
  weightNav: number
  /** gross / total gross */
  share: number
  count: number
}

export interface PositionRow {
  symbol: string
  marketValue: number
  /** MV / NAV */
  weight: number
  /** |MV| / gross */
  absWeight: number
  side: 'Long' | 'Short'
  assetClass: string
  sector: string
  region: string
  currency: string
  stale: boolean
}

export interface PositionMetrics {
  nav: number
  cash: number
  gross: number
  net: number
  long: number
  short: number
  leverage: number
  top1: number
  top3: number
  top5: number
  top10: number
  hhi: number
  effectiveN: number
  sectorHhi: number
  assetHhi: number
  maxPositionWeight: number
  positions: PositionRow[]
  dims: Record<Dim, Bucket[]>
  positionCount: number
  excludedCount: number
  staleCount: number
  coveragePct: number
}

export interface Contributor {
  key: string
  /** the weight (of NAV) this contributor carries */
  weight: number
  /** its share of the metric, 0..1, when that is meaningful */
  share?: number
}

export interface DrawdownStats {
  current: number
  max: number
  peakDate: string | null
  troughDate: string | null
  recoveryDate: string | null
  daysSincePeak: number
  underwaterDays: number
  /** the window of the maximum drawdown: from its peak to its recovery (or the last date while still under water) */
  window: { from: string; to: string } | null
}

export interface VarResult { status: 'ok' | 'insufficient_history'; value: number | null; observations: number }

/** Everything a limit can look at. */
export interface MetricSet extends PositionMetrics {
  drawdown: number
  maxDrawdown: number
  var95: number | null
  var99: number | null
}

export class DomainError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
  }
}
