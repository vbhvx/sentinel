import { createHash } from 'node:crypto'
import { pool } from './db'

/** jsonb does not keep key order, so the hash uses a key-sorted form. */
export function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`
  if (v && typeof v === 'object') return `{${Object.entries(v as object).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${canon(x)}`).join(',')}}`
  return JSON.stringify(v)
}

export interface AuditInput {
  workspaceId: string | null
  actorType: 'user' | 'api_key' | 'system'
  actorId: string
  actorLabel: string
  action: string
  target?: string
  metadata?: Record<string, unknown>
  ip?: string
}

/** Append one audit row, chained to the previous row of the same workspace: hash = SHA-256(prev_hash | fields). */
export async function audit(a: AuditInput): Promise<void> {
  const c = await pool().connect()
  try {
    await c.query('BEGIN')
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [a.workspaceId ?? 'global'])
    const prev = await c.query('SELECT hash FROM audit_log WHERE workspace_id IS NOT DISTINCT FROM $1 ORDER BY id DESC LIMIT 1', [a.workspaceId])
    const prevHash: string = prev.rows[0]?.hash ?? '0'.repeat(64)
    const meta = canon(a.metadata ?? {})
    const hash = createHash('sha256').update([prevHash, a.actorType, a.actorId, a.action, a.target ?? '', meta].join('|')).digest('hex')
    await c.query(
      `INSERT INTO audit_log(workspace_id, actor_type, actor_id, actor_label, action, target, metadata, ip, prev_hash, hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10)`,
      [a.workspaceId, a.actorType, a.actorId, a.actorLabel, a.action, a.target ?? '', meta, a.ip ?? '', prevHash, hash],
    )
    await c.query('COMMIT')
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {})
    throw e
  } finally {
    c.release()
  }
}

export async function verifyAuditChain(workspaceId: string): Promise<{ ok: boolean; rows: number; brokenAt?: number }> {
  const { rows } = await pool().query('SELECT id, actor_type, actor_id, action, target, metadata, prev_hash, hash FROM audit_log WHERE workspace_id = $1 ORDER BY id', [workspaceId])
  let prev = '0'.repeat(64)
  for (const r of rows) {
    const h = createHash('sha256').update([prev, r.actor_type, r.actor_id, r.action, r.target, canon(r.metadata)].join('|')).digest('hex')
    if (r.prev_hash !== prev || r.hash !== h) return { ok: false, rows: rows.length, brokenAt: r.id }
    prev = r.hash
  }
  return { ok: true, rows: rows.length }
}

export interface AuditRow { id: number; actor_type: string; actor_id: string; actor_label: string; action: string; target: string; metadata: Record<string, unknown>; ip: string; created_at: Date }

/** Newest first, keyset-paginated on id. `q` searches action, target and actor. */
export async function searchAudit(workspaceId: string, o: { q?: string; before?: number; limit?: number } = {}): Promise<AuditRow[]> {
  const q = o.q?.trim() ? `%${o.q.trim().replace(/[\\%_]/g, '\\$&')}%` : null
  const { rows } = await pool().query(
    `SELECT id, actor_type, actor_id, actor_label, action, target, metadata, ip, created_at FROM audit_log
      WHERE workspace_id = $1 AND ($2::bigint IS NULL OR id < $2)
        AND ($3::text IS NULL OR action ILIKE $3 OR target ILIKE $3 OR actor_label ILIKE $3 OR metadata::text ILIKE $3)
      ORDER BY id DESC LIMIT $4`,
    [workspaceId, o.before ?? null, q, Math.min(o.limit ?? 50, 500)],
  )
  return rows
}
