import { absUrl, sendMail } from './mail'
import { notify } from './notifications'
import type { NotifKind } from './notifications'
import { query, tx } from './db'
import { WEBHOOK_EVENTS } from './events'
import { deliverDue } from './webhooks'
import { formatValue } from '@/risk/limits'
import type { Metric } from '@/risk/limits'

interface Event { id: number; workspace_id: string; event_id: string; topic: string; payload: Record<string, any>; created_at: Date }

/**
 * Turn domain events into in-app notifications, dev-mailbox e-mail and signed webhook deliveries (the outbox dispatcher, SYSTEM_ARCH 12.4).
 * At-least-once: an event is marked dispatched after it was handled; webhook deliveries dedupe on (webhook, event id). A deactivated owner's
 * workspace is paused: nothing is sent, and the events are consumed so they do not pile up.
 */
export async function dispatchOutbox(max = 500): Promise<number> {
  let handled = 0
  while (handled < max) {
    const n = await tx(async (t) => {
      const batch = await t.rows<Event>(`SELECT id, workspace_id, event_id, topic, payload, created_at FROM outbox WHERE dispatched_at IS NULL ORDER BY id LIMIT 100 FOR UPDATE SKIP LOCKED`)
      for (const e of batch) {
        try { await handle(e) } catch (err) { console.error(JSON.stringify({ level: 'error', msg: 'dispatch failed', topic: e.topic, id: e.id, error: (err as Error).message })) }
      }
      if (batch.length) await t.rows('UPDATE outbox SET dispatched_at = now() WHERE id = ANY($1)', [batch.map((b) => b.id)])
      return batch.length
    })
    if (!n) break
    handled += n
  }
  if (handled) await deliverDue()
  return handled
}

async function recipients(workspaceId: string, portfolioId: string | undefined, roles: string[]) {
  return query<{ id: string; email: string; name: string; email_verified_at: Date | null; role: string }>(
    `SELECT u.id, u.email, u.name, u.email_verified_at, m.role FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.workspace_id = $1 AND m.role = ANY($2) AND u.status = 'active'
        AND ($3::text IS NULL OR m.role IN ('owner','admin') OR NOT EXISTS (SELECT 1 FROM portfolios p WHERE p.id = $3 AND p.restricted)
             OR EXISTS (SELECT 1 FROM portfolio_access a WHERE a.portfolio_id = $3 AND a.user_id = u.id))`,
    [workspaceId, roles, portfolioId ?? null],
  )
}

async function handle(e: Event): Promise<void> {
  const owner = await query<{ status: string }>('SELECT u.status FROM workspaces w JOIN users u ON u.id = w.owner_id WHERE w.id = $1', [e.workspace_id])
  if (!owner[0] || owner[0].status !== 'active') return // paused
  const p = e.payload
  if (e.topic === 'snapshot.failed') {
    for (const r of await recipients(e.workspace_id, p.portfolio_id, ['owner', 'admin', 'analyst'])) {
      await notify(r.id, 'snapshot', `Snapshot for ${p.as_of} failed`, String(p.reason ?? ''), `/app/portfolios/${p.portfolio_id}/history`, e.workspace_id)
    }
    return
  }
  const isAlert = e.topic === 'alert.opened' || e.topic === 'alert.escalated' || e.topic === 'alert.resolved'
  if (isAlert && !p.suppressed) {
    const kind: NotifKind = p.kind === 'LIMIT' || !p.kind ? 'breach' : 'quality'
    const verb = e.topic === 'alert.opened' ? 'Alert opened' : e.topic === 'alert.escalated' ? 'Alert escalated' : 'Alert resolved'
    const metric = p.metric as Metric
    const detail = p.value !== undefined && metric ? `${p.portfolio_name}: ${formatValue(metric, Number(p.value))} against ${formatValue(metric, Number(p.threshold))} (${p.severity}).` : String(p.reason ?? '')
    const href = `/app/alerts/${p.alert_id}`
    for (const r of await recipients(e.workspace_id, p.portfolio_id, ['owner', 'admin', 'analyst', 'viewer'])) {
      await notify(r.id, kind, `${verb}: ${p.title ?? 'a limit'}`, detail, href, e.workspace_id)
      const prefs = await query<{ notif_prefs: Record<string, boolean> }>('SELECT notif_prefs FROM users WHERE id = $1', [r.id])
      if (r.email_verified_at && prefs[0]?.notif_prefs[kind] !== false) {
        await sendMail(r.email, `[Sentinel] ${verb}: ${p.title ?? ''}`, `${detail}\n\nSeverity ${p.severity}. As of ${p.as_of}.\n\nOpen the alert: ${absUrl(href)}\n\nSimulation; not advice.`, absUrl(href))
      }
    }
  }
  if ((WEBHOOK_EVENTS as readonly string[]).includes(e.topic) && !(isAlert && p.suppressed)) {
    const envelope = JSON.stringify({ id: e.event_id, type: e.topic, created_at: e.created_at.toISOString(), data: e.payload })
    await query(
      `INSERT INTO webhook_deliveries(webhook_id, event_id, event_type, payload)
       SELECT w.id, $2, $3, $4::jsonb FROM webhooks w WHERE w.workspace_id = $1 AND w.enabled AND $3 = ANY(w.events) ON CONFLICT (webhook_id, event_id) DO NOTHING`,
      [e.workspace_id, e.event_id, e.topic, envelope],
    )
  }
}
