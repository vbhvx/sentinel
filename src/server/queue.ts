import { one, query } from './db'
import type { Tx } from './db'
import { DomainError } from '@/risk/types'
import { computeSnapshot, failSnapshot } from './pipeline'

export interface Job {
  id: number
  kind: 'compute' | 'recompute_stale'
  portfolio_id: string
  snapshot_id: string
  snapshot_version: number
  as_of: string
  attempts: number
}

export const MAX_ATTEMPTS = 5
const LEASE_SECONDS = 120

/** Enqueue a compute job. A pending job for the same snapshot version is not duplicated. */
export async function enqueueCompute(t: Pick<Tx, 'rows' | 'one'>, snap: { id: string; portfolio_id: string; version: number; as_of: string }, kind: Job['kind'] = 'compute'): Promise<void> {
  const dup = await t.one(`SELECT 1 AS x FROM jobs WHERE snapshot_id = $1 AND snapshot_version = $2 AND status = 'pending'`, [snap.id, snap.version])
  if (dup) return
  await t.rows(
    `INSERT INTO jobs(kind, portfolio_id, snapshot_id, snapshot_version, as_of) VALUES ($1,$2,$3,$4,$5)`,
    [kind, snap.portfolio_id, snap.id, snap.version, snap.as_of],
  )
}

/**
 * Claim the next runnable job with FOR UPDATE SKIP LOCKED. A job is runnable when it is pending and due, or running with an expired lease
 * (a crashed worker). Within one portfolio jobs run strictly in as_of order and never two at once, so the NAV chain is built in date order.
 */
export async function claimJob(portfolioId?: string): Promise<Job | undefined> {
  return one<Job>(
    `WITH next AS (
       SELECT j.id FROM jobs j
        WHERE (j.status = 'pending' AND j.run_at <= now() OR (j.status = 'running' AND j.locked_at < now() - ($2 || ' seconds')::interval))
          AND ($1::text IS NULL OR j.portfolio_id = $1)
          AND NOT EXISTS (
            SELECT 1 FROM jobs x WHERE x.portfolio_id = j.portfolio_id AND x.id <> j.id
              AND ((x.status = 'running' AND x.locked_at >= now() - ($2 || ' seconds')::interval)
                OR (x.status = 'pending' AND x.run_at <= now() AND (x.as_of < j.as_of OR (x.as_of = j.as_of AND x.id < j.id)))))
        ORDER BY j.as_of, j.id LIMIT 1 FOR UPDATE SKIP LOCKED)
     UPDATE jobs SET status = 'running', locked_at = now(), attempts = jobs.attempts + 1 FROM next WHERE jobs.id = next.id
     RETURNING jobs.id, jobs.kind, jobs.portfolio_id, jobs.snapshot_id, jobs.snapshot_version, to_char(jobs.as_of, 'YYYY-MM-DD') AS as_of, jobs.attempts`,
    [portfolioId ?? null, String(LEASE_SECONDS)],
  )
}

/** Retry delay: 5 s doubling to 10 min, with jitter. */
export const backoffMs = (attempt: number, rand = Math.random()): number => Math.min(600_000, 5_000 * 2 ** (attempt - 1)) * (0.8 + 0.4 * rand)

export interface DrainResult { done: number; failed: number; retried: number }

/** Run due jobs until none are left (or `max`). Safe to call from the request that enqueued them, from the worker script, or from a scheduler. */
export async function drainJobs(opts: { portfolioId?: string; max?: number } = {}): Promise<DrainResult> {
  const out: DrainResult = { done: 0, failed: 0, retried: 0 }
  for (let n = 0; n < (opts.max ?? 1000); n++) {
    const job = await claimJob(opts.portfolioId)
    if (!job) break
    try {
      await computeSnapshot(job.snapshot_id, job.snapshot_version)
      await query(`UPDATE jobs SET status = 'done', finished_at = now(), error = NULL WHERE id = $1`, [job.id])
      out.done++
    } catch (e) {
      const msg = (e as Error).message.slice(0, 500)
      if (e instanceof DomainError || job.attempts >= MAX_ATTEMPTS) {
        await query(`UPDATE jobs SET status = 'failed', finished_at = now(), error = $2 WHERE id = $1`, [job.id, msg])
        await markFailed(job, e instanceof DomainError ? msg : `Failed after ${job.attempts} attempts: ${msg}`)
        out.failed++
      } else {
        await query(`UPDATE jobs SET status = 'pending', locked_at = NULL, error = $2, run_at = now() + ($3 || ' milliseconds')::interval WHERE id = $1`, [job.id, msg, String(Math.round(backoffMs(job.attempts)))])
        out.retried++
      }
    }
  }
  return out
}

async function markFailed(job: Job, reason: string): Promise<void> {
  await failSnapshot(job.snapshot_id, job.snapshot_version, reason)
}
