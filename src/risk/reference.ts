/**
 * Reference data behind an interface (SYSTEM_ARCH 23.2). The only implementation is the bundled sample set: fictional instruments in the
 * `reference_instruments` table and fixed FX rates. A real provider would implement the same shape; none is called in this build.
 */
export interface Classification { assetClass: string; sector: string; region: string }

/** Units of USD per one unit of the currency. Fixed, simulated rates. */
export const USD_PER = { USD: 1, EUR: 1.08, GBP: 1.27, JPY: 0.0067, INR: 0.012 } as const

export function fxRate(base: string, currency: string): number | null {
  const a = USD_PER[currency as keyof typeof USD_PER]
  const b = USD_PER[base as keyof typeof USD_PER]
  return a && b ? a / b : null
}

export const UNCLASSIFIED = 'Unclassified'

/** override > supplied in the snapshot > reference table > "Unclassified", field by field. */
export function resolveClassification(
  supplied: Partial<Classification> | undefined,
  override: Classification | undefined,
  ref: Classification | null | undefined,
): Classification {
  const pick = (k: keyof Classification): string => override?.[k] || supplied?.[k] || ref?.[k] || UNCLASSIFIED
  return { assetClass: pick('assetClass'), sector: pick('sector'), region: pick('region') }
}
