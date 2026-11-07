import { ulid } from './crypto'

export type IdPrefix = 'pf' | 'snap' | 'lim' | 'alt' | 'cls' | 'wh'

/** Prefixed ULIDs (SYSTEM_ARCH 4.2): sortable by time, and the prefix says what the id names. Lower-case so they survive URLs and e-mail clients. */
export const newId = (prefix: IdPrefix): string => `${prefix}_${ulid().toLowerCase()}`

export const ID_RE: Record<IdPrefix, RegExp> = {
  pf: /^pf_[0-9a-z]{26}$/, snap: /^snap_[0-9a-z]{26}$/, lim: /^lim_[0-9a-z]{26}$/, alt: /^alt_[0-9a-z]{26}$/, cls: /^cls_[0-9a-z]{26}$/, wh: /^wh_[0-9a-z]{26}$/,
}
export const isId = (prefix: IdPrefix, s: unknown): s is string => typeof s === 'string' && ID_RE[prefix].test(s)
