import { addDays, sampleDay1, sampleDay2, sampleHistory, todayDate } from '@/risk/sample'
import { dispatchOutbox } from './dispatcher'
import { AppError } from './errors'
import type { Principal } from './principal'
import { drainJobs } from './queue'
import { putSnapshot } from './snapshots'
import type { PutResult } from './snapshots'
import { loadPortfolio } from './portfolios'
import { assertCan } from './principal'

export type SampleKind = 'day1' | 'day2' | 'history'

/**
 * Sample positions for learning: fictional instruments with generated prices (virtual funds). `day1` has ACME at 14% of NAV, `day2` pushes
 * it to 19%, and `history` backfills 150 business days so the drawdown and trend views have something to show. All go through the real
 * ingest path and the real compute queue.
 */
export async function loadSample(p: Principal, portfolioId: string, kind: SampleKind): Promise<PutResult> {
  assertCan(p, 'edit')
  await loadPortfolio(p, portfolioId, 'edit')
  const today = todayDate()
  if (kind === 'day1') return putSnapshot(p, portfolioId, addDays(today, -1), sampleDay1(), 'sample')
  if (kind === 'day2') return putSnapshot(p, portfolioId, today, sampleDay2(), 'sample')
  if (kind !== 'history') throw new AppError('BAD_REQUEST', 'Unknown sample.')
  const days = sampleHistory(addDays(today, -1), 150)
  let last: PutResult | undefined
  for (const s of days) last = await putSnapshot(p, portfolioId, s.as_of, s.snapshot, 'sample', { drain: false })
  await drainJobs({ portfolioId, max: 1000 }) // date order per portfolio, one at a time
  await dispatchOutbox()
  return last!
}
