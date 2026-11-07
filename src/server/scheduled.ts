import { dispatchOutbox } from './dispatcher'
import { query, tx } from './db'
import { emit } from './events'
import { newId } from './ids'
import { lifecycleSweep } from './identity'
import { drainJobs } from './queue'
import { deliverDue } from './webhooks'
import { PLANS } from '@/lib/plans'

export interface ScheduledReport { jobs: { done: number; failed: number; retried: number }; stale_alerts: number; purged_snapshots: number; accounts_purged: number; events: number; deliveries: { delivered: number; failed: number; dead: number } }

/**
 * Staleness can itself alert (SYSTEM_ARCH 8.11): a portfolio whose newest snapshot is older than its stale limit gets a STALE_DATA alert,
 * which resolves when the next snapshot arrives. Only portfolios of active accounts are swept.
 */
export async function sweepStale(now = new Date()): Promise<number> {
  const today = now.toISOString().slice(0, 10)
  const due = await query<{ id: string; workspace_id: string; name: string; as_of: string; limit_days: number; age: number }>(
    `SELECT p.id, p.workspace_id, p.name, s.as_of, p.stale_limit_days AS limit_days, ($1::date - s.as_of)::int AS age
       FROM portfolios p JOIN workspaces w ON w.id = p.workspace_id JOIN users u ON u.id = w.owner_id
       JOIN LATERAL (SELECT as_of FROM snapshots WHERE portfolio_id = p.id AND status IN ('ready','stale') ORDER BY as_of DESC LIMIT 1) s ON true
      WHERE p.archived_at IS NULL AND u.status = 'active' AND ($1::date - s.as_of) > p.stale_limit_days
        AND NOT EXISTS (SELECT 1 FROM alerts a WHERE a.portfolio_id = p.id AND a.kind = 'STALE_DATA' AND a.status IN ('OPEN','ACKNOWLEDGED'))`,
    [today],
  )
  let opened = 0
  for (const d of due) {
    await tx(async (t) => {
      const id = newId('alt')
      const row = await t.one<{ id: string }>(
        `INSERT INTO alerts(id, workspace_id, portfolio_id, kind, title, metric, operator, status, severity, current_value, threshold, as_of, scope_label)
         VALUES ($1,$2,$3,'STALE_DATA',$4,'snapshot_age_days','<=','OPEN','INFO',$5,$6,$7,'portfolio') ON CONFLICT DO NOTHING RETURNING id`,
        [id, d.workspace_id, d.id, `No snapshot for ${d.age} days (the stale limit is ${d.limit_days})`, d.age, d.limit_days, d.as_of],
      )
      if (!row) return
      await t.rows(`INSERT INTO alert_events(alert_id, type, payload) VALUES ($1,'opened',$2::jsonb)`, [id, JSON.stringify({ age_days: d.age })])
      await emit(t, d.workspace_id, 'alert.opened', { alert_id: id, portfolio_id: d.id, portfolio_name: d.name, kind: 'STALE_DATA', title: `No snapshot for ${d.age} days`, metric: 'snapshot_age_days', severity: 'INFO', status: 'OPEN', value: d.age, threshold: d.limit_days, as_of: d.as_of, reason: `The newest snapshot of ${d.name} is from ${d.as_of}.` })
      opened++
    })
  }
  return opened
}

/** Drop snapshots older than the plan's retention. Metrics and holdings go with them (they are derived). */
export async function purgeRetention(now = new Date()): Promise<number> {
  let n = 0
  for (const plan of Object.values(PLANS)) {
    const cutoff = new Date(now.getTime() - plan.retentionDays * 86_400_000).toISOString().slice(0, 10)
    const rows = await query<{ id: string }>(
      `DELETE FROM snapshots s USING workspaces w WHERE s.workspace_id = w.id AND w.plan = $1 AND s.as_of < $2 RETURNING s.id`, [plan.id, cutoff],
    )
    await query(`DELETE FROM nav_series n USING portfolios p, workspaces w WHERE n.portfolio_id = p.id AND p.workspace_id = w.id AND w.plan = $1 AND n.as_of < $2`, [plan.id, cutoff])
    n += rows.length
  }
  return n
}

/** Everything a scheduler should run: the queue, the outbox, stale sweeps, webhook retries, retention and the account lifecycle. */
export async function runScheduled(now = new Date()): Promise<ScheduledReport> {
  const jobs = await drainJobs()
  const stale_alerts = await sweepStale(now)
  const events = await dispatchOutbox()
  const deliveries = await deliverDue(100, now)
  const purged_snapshots = await purgeRetention(now)
  const accounts = await lifecycleSweep(now)
  return { jobs, stale_alerts, purged_snapshots, accounts_purged: accounts.purgedDeactivated, events, deliveries }
}
