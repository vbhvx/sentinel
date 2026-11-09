import { createHash } from 'node:crypto'

/** Key-sorted JSON so that equal values always hash equally, whatever order jsonb or JS gave the keys. */
export function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`
  if (v && typeof v === 'object') return `{${Object.entries(v as object).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${canon(x)}`).join(',')}}`
  return JSON.stringify(v)
}

export const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex')
export const inputsHash = (v: unknown): string => sha256Hex(canon(v))
