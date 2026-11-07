import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { audit } from './audit'
import { hashSecret, randomToken, safeEqual } from './crypto'
import { one, query } from './db'
import { AppError } from './errors'
import { confirmPassword } from './identity'
import type { UserRow } from './identity'
import { take } from './ratelimit'
import { membership, requireRole } from './workspaces'
import { SCOPES } from '@/lib/plans'
import type { Scope } from '@/lib/plans'

export interface ApiKeyRow { id: string; workspace_id: string; name: string; prefix: string; scopes: Scope[]; expires_at: Date | null; last_used_at: Date | null; revoked_at: Date | null; created_at: Date }
export interface KeyPrincipal { keyId: string; workspaceId: string; name: string; scopes: Scope[] }

const nameSchema = z.string().trim().min(1, 'Name the key.').max(60)
export const MAX_ACTIVE_KEYS = 10

/**
 * Create a workspace API key (`snk_<prefix>_<secret>`). Needs a verified email, the admin role and the account password (step-up).
 * The secret is returned once; only a keyed hash is stored.
 */
export async function createApiKey(user: UserRow, workspaceId: string, name: string, scopes: string[], password: string, expiresInDays?: number): Promise<{ key: string; row: ApiKeyRow }> {
  const m = await membership(user.id, workspaceId)
  if (!m) throw new AppError('NOT_FOUND', 'Workspace not found.')
  requireRole(m.role, 'admin', 'create API keys')
  if (!user.email_verified_at) throw new AppError('EMAIL_UNVERIFIED', 'Verify your email before creating API keys.')
  await confirmPassword(user, password)
  const n = nameSchema.safeParse(name)
  if (!n.success) throw new AppError('BAD_REQUEST', n.error.issues[0]!.message)
  const sc = [...new Set(scopes)].filter((s): s is Scope => (SCOPES as string[]).includes(s))
  if (!sc.length) throw new AppError('BAD_REQUEST', 'Choose at least one scope.')
  if (expiresInDays !== undefined && (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 365)) throw new AppError('BAD_REQUEST', 'Expiry is 1 to 365 days.')
  const active = (await one<{ n: number }>('SELECT count(*)::int AS n FROM api_keys WHERE workspace_id = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())', [workspaceId]))!.n
  if (active >= MAX_ACTIVE_KEYS) throw new AppError('CONFLICT', `A workspace holds at most ${MAX_ACTIVE_KEYS} active keys. Revoke one first.`)
  const prefix = randomBytes(5).toString('hex').slice(0, 8)
  const secret = randomToken(24)
  const row = (await one<ApiKeyRow>(
    `INSERT INTO api_keys(workspace_id, name, prefix, key_hash, scopes, created_by, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6, CASE WHEN $7::int IS NULL THEN NULL ELSE now() + ($7::int * interval '1 day') END)
     RETURNING id, workspace_id, name, prefix, scopes, expires_at, last_used_at, revoked_at, created_at`,
    [workspaceId, n.data, prefix, hashSecret(secret), sc, user.id, expiresInDays ?? null],
  ))!
  await query(`INSERT INTO checklist_items(user_id, item) VALUES ($1,'key') ON CONFLICT DO NOTHING`, [user.id])
  await audit({ workspaceId, actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'api_key.create', target: prefix, metadata: { name: n.data, scopes: sc } })
  return { key: `snk_${prefix}_${secret}`, row }
}

export const listApiKeys = (workspaceId: string) =>
  query<ApiKeyRow>(
    `SELECT id, workspace_id, name, prefix, scopes, expires_at, last_used_at, revoked_at, created_at FROM api_keys WHERE workspace_id = $1 ORDER BY created_at DESC`,
    [workspaceId],
  )

export async function revokeApiKey(user: UserRow, workspaceId: string, keyId: string, password: string): Promise<void> {
  const m = await membership(user.id, workspaceId)
  if (!m) throw new AppError('NOT_FOUND', 'Workspace not found.')
  requireRole(m.role, 'admin', 'revoke API keys')
  await confirmPassword(user, password)
  const r = await one<{ prefix: string }>('UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND workspace_id = $2 AND revoked_at IS NULL RETURNING prefix', [keyId, workspaceId])
  if (!r) throw new AppError('NOT_FOUND', 'Key not found or already revoked.')
  await audit({ workspaceId, actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'api_key.revoke', target: r.prefix })
}

const KEY = /^snk_([0-9a-f]{8})_([A-Za-z0-9_-]{20,})$/

/** Authenticate an Authorization header. Keys stop working when revoked, expired, or when the workspace owner's account is not active. */
export async function authenticateKey(header: string | null): Promise<KeyPrincipal | null> {
  const m = header && /^Bearer\s+(\S+)$/i.exec(header)
  const k = m && KEY.exec(m[1]!)
  if (!k) return null
  const lim = take(`keyauth:${k[1]}`, 5, 30)
  if (!lim.ok) throw new AppError('RATE_LIMITED', 'Too many requests with this key.', { retry_after: lim.retryAfterSec })
  const row = await one<{ id: string; workspace_id: string; name: string; key_hash: string; scopes: Scope[]; last_used_at: Date | null; status: string }>(
    `SELECT k.id, k.workspace_id, k.name, k.key_hash, k.scopes, k.last_used_at, u.status
       FROM api_keys k JOIN workspaces w ON w.id = k.workspace_id JOIN users u ON u.id = w.owner_id
      WHERE k.prefix = $1 AND k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at > now())`,
    [k[1]],
  )
  if (!row || !safeEqual(row.key_hash, hashSecret(k[2]!)) || row.status !== 'active') return null
  if (!row.last_used_at || Date.now() - row.last_used_at.getTime() > 60_000) await query('UPDATE api_keys SET last_used_at = now() WHERE id = $1', [row.id])
  return { keyId: row.id, workspaceId: row.workspace_id, name: row.name, scopes: row.scopes }
}
