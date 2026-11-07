import { one, query } from './db'
import type { UserRow } from './identity'

/** The launch checklist: the closest thing to a tutorial. State-derived items are read from the data; the rest are marked when the user does them. */
export const CHECKLIST = [
  { id: 'verify', label: 'Verify your email', href: '/app/settings', hint: 'Needed to create API keys and webhooks.' },
  { id: 'import', label: 'Import positions', href: '/app/portfolios', hint: 'Upload a CSV, type the positions in, or load the sample.' },
  { id: 'treemap', label: 'Read the exposure treemap', href: '/app/portfolios', hint: 'Each tile is a position or a sector, sized by market value.' },
  { id: 'limit', label: 'Set a position-weight limit', href: '/app/portfolios', hint: 'For example: single position weight at most 15%.' },
  { id: 'snapshot2', label: 'Push a second snapshot', href: '/app/portfolios', hint: 'The sample "next day" pushes ACME to 19% of NAV.' },
  { id: 'ack', label: 'Acknowledge a breach alert', href: '/app/alerts', hint: 'Open the alert, read the contributors, add a note.' },
  { id: 'key', label: 'Create an API key', href: '/app/settings/security#api-keys', hint: 'Scopes: snapshot:write, risk:read, alert:read.' },
] as const
export type ChecklistId = (typeof CHECKLIST)[number]['id']

export async function checklist(user: Pick<UserRow, 'id' | 'email_verified_at'>, workspaceId: string) {
  const rows = await query<{ item: string }>('SELECT item FROM checklist_items WHERE user_id = $1', [user.id])
  const done = new Set(rows.map((r) => r.item))
  if (user.email_verified_at) done.add('verify')
  const first = await one<{ id: string }>('SELECT id FROM portfolios WHERE workspace_id = $1 AND archived_at IS NULL ORDER BY created_at LIMIT 1', [workspaceId])
  const state = (await one<{ snaps: number; lim: number; keys: number; acks: number; max_snaps: number }>(
    `SELECT (SELECT count(*)::int FROM snapshots WHERE workspace_id = $1) AS snaps,
            (SELECT count(*)::int FROM limits WHERE workspace_id = $1 AND metric = 'max_position_weight') AS lim,
            (SELECT count(*)::int FROM api_keys WHERE workspace_id = $1 AND revoked_at IS NULL) AS keys,
            (SELECT count(*)::int FROM alerts WHERE workspace_id = $1 AND acknowledged_by IS NOT NULL) AS acks,
            (SELECT COALESCE(max(c), 0)::int FROM (SELECT count(*) AS c FROM snapshots WHERE workspace_id = $1 GROUP BY portfolio_id) x) AS max_snaps`,
    [workspaceId],
  ))!
  if (state.snaps > 0) done.add('import')
  if (state.lim > 0) done.add('limit')
  if (state.max_snaps >= 2) done.add('snapshot2')
  if (state.acks > 0) done.add('ack')
  if (state.keys > 0) done.add('key')
  return CHECKLIST.map((c) => ({
    ...c,
    href: first && (c.id === 'treemap') ? `/app/portfolios/${first.id}/exposure` : first && (c.id === 'limit') ? `/app/portfolios/${first.id}/limits` : first && c.id === 'snapshot2' ? `/app/portfolios/${first.id}/history` : first && c.id === 'import' ? `/app/portfolios/${first.id}/import` : c.href,
    done: done.has(c.id),
  }))
}

export async function markChecklist(userId: string, item: ChecklistId): Promise<void> {
  await query('INSERT INTO checklist_items(user_id, item) VALUES ($1,$2) ON CONFLICT DO NOTHING', [userId, item])
}

export const recentActivity = (workspaceId: string, limit = 8) =>
  query<{ id: number; actor_label: string; action: string; target: string; created_at: Date }>(
    'SELECT id, actor_label, action, target, created_at FROM audit_log WHERE workspace_id = $1 ORDER BY id DESC LIMIT $2',
    [workspaceId, limit],
  )

export interface AnalyticsRow { day: string; snapshots: number; failed: number; alerts_opened: number }
/** Daily activity for the Analytics page: snapshots received and alerts opened per day. */
export const dailyActivity = (workspaceId: string, days = 30) =>
  query<AnalyticsRow>(
    `WITH d AS (SELECT generate_series(current_date - ($2::int - 1), current_date, interval '1 day')::date AS day)
     SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
            (SELECT count(*)::int FROM snapshots s WHERE s.workspace_id = $1 AND s.updated_at::date = d.day) AS snapshots,
            (SELECT count(*)::int FROM snapshots s WHERE s.workspace_id = $1 AND s.status = 'failed' AND s.updated_at::date = d.day) AS failed,
            (SELECT count(*)::int FROM alerts a WHERE a.workspace_id = $1 AND a.first_breached_at::date = d.day) AS alerts_opened
       FROM d ORDER BY d.day`,
    [workspaceId, days],
  )
