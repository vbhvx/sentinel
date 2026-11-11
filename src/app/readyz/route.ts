import { route } from '@/server/api'
import { one } from '@/server/db'

export const dynamic = 'force-dynamic'

/** Ready when the database answers. Queue lag is reported, and a queue more than two minutes behind marks the instance degraded (not unready). */
export const GET = route(async () => {
  try {
    const r = await one<{ lag: number | null; pending: number }>(
      `SELECT EXTRACT(EPOCH FROM (now() - min(run_at)))::float AS lag, count(*)::int AS pending FROM jobs WHERE status = 'pending' AND run_at <= now()`,
    )
    const lag = r?.lag ?? 0
    return { status: lag > 120 ? 'degraded' : 'ready', queue_lag_s: Math.round(lag), pending_jobs: r?.pending ?? 0 }
  } catch {
    return { status: 503, body: { status: 'database unreachable' } }
  }
}, { perm: 'public' })
