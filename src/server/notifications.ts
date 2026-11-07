import { one, query } from './db'

export type NotifKind = 'breach' | 'quality' | 'snapshot' | 'invites' | 'product' | 'security'

/** Creates an in-app notification unless the user switched that category off (security always goes through). */
export async function notify(userId: string, kind: NotifKind, title: string, body = '', href?: string, workspaceId?: string): Promise<void> {
  if (kind !== 'security') {
    const u = await one<{ notif_prefs: Record<string, boolean> }>('SELECT notif_prefs FROM users WHERE id = $1', [userId])
    if (!u || u.notif_prefs[kind] === false) return
  }
  const active = await one<{ status: string }>('SELECT status FROM users WHERE id = $1', [userId])
  if (active?.status !== 'active') return // deactivated accounts get nothing
  await query('INSERT INTO notifications(user_id, workspace_id, kind, title, body, href) VALUES ($1,$2,$3,$4,$5,$6)', [userId, workspaceId ?? null, kind, title, body, href ?? null])
}

export const unreadCount = async (userId: string): Promise<number> =>
  Number((await one<{ n: number }>('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [userId]))?.n ?? 0)

export const listNotifications = (userId: string, limit = 100) =>
  query<{ id: string; kind: string; title: string; body: string; href: string | null; read_at: Date | null; created_at: Date }>(
    'SELECT id, kind, title, body, href, read_at, created_at FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2',
    [userId, limit],
  )

export const markAllRead = (userId: string) => query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [userId])
export const markRead = (userId: string, id: string) => query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND id = $2', [userId, id])
