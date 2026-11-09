/** Herfindahl-Hirschman index of a set of shares that sum to 1: sum of squares, between 1/n and 1. */
export function hhi(shares: number[]): number {
  let s = 0
  for (const x of shares) s += x * x
  return s
}

/** 1 / HHI: the number of equally weighted positions that would give the same concentration. 0 when there is nothing to measure. */
export const effectiveN = (h: number): number => (h > 0 ? 1 / h : 0)

/** Sum of the k largest shares. */
export function topK(shares: number[], k: number): number {
  return [...shares].sort((a, b) => b - a).slice(0, k).reduce((s, x) => s + x, 0)
}

/** Absolute weights a_i = |MV_i| / gross, which sum to 1 for long, short and mixed books alike. */
export function absWeights(marketValues: number[]): number[] {
  const gross = marketValues.reduce((s, v) => s + Math.abs(v), 0)
  return gross > 0 ? marketValues.map((v) => Math.abs(v) / gross) : marketValues.map(() => 0)
}
