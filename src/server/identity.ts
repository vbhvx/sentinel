import * as OTPAuth from 'otpauth'
import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { audit } from './audit'
import { decrypt, encrypt, hashSecret, randomToken, safeEqual, sixDigits } from './crypto'
import { one, query, tx } from './db'
import type { Tx } from './db'
import { AppError } from './errors'
import { absUrl, sendMail } from './mail'
import { checkPassword, hashPassword, passwordProblem } from './passwords'
import { take } from './ratelimit'
import { isPlanId } from '@/lib/plans'

export interface ReqCtx { ip: string; ua: string }
export const NO_CTX: ReqCtx = { ip: '', ua: '' }

export interface UserRow {
  id: string
  email: string
  name: string
  password_hash: string
  email_verified_at: Date | null
  status: 'active' | 'deactivated' | 'delete_pending'
  deactivated_at: Date | null
  delete_requested_at: Date | null
  totp_secret_enc: string | null
  totp_enabled: boolean
  email_otp_enabled: boolean
  org_name: string
  role_title: string
  use_case: string
  theme: 'system' | 'light' | 'dark'
  locale: string
  timezone: string
  notif_prefs: Record<string, boolean>
  onboarding_step: number
  onboarding_done: boolean
  signup_plan: string | null
  failed_logins: number
  locked_until: Date | null
  last_auth_at: Date
  created_at: Date
}

const DAY = 86_400_000
export const SESSION_IDLE_MS = 30 * DAY
export const SESSION_ABSOLUTE_MS = 90 * DAY

const emailSchema = z.string().trim().toLowerCase().email().max(254)
const nameSchema = z.string().trim().min(1, 'Enter your name.').max(100)

export function slugify(s: string): string {
  const base = s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  return base || 'workspace'
}

export async function uniqueSlug(t: Pick<Tx, 'one'>, name: string): Promise<string> {
  const base = slugify(name)
  for (let i = 0; i < 20; i++) {
    const s = i === 0 ? base : `${base}-${randomBytes(2).toString('hex')}`
    if (!(await t.one('SELECT 1 AS x FROM workspaces WHERE slug = $1', [s]))) return s
  }
  return `${base}-${randomToken(6).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`
}

// ------------------------------------------------------------------------------------------------ tokens

async function issueToken(userId: string, purpose: 'verify' | 'reset', ttlMs: number, t?: Tx): Promise<string> {
  const raw = randomToken(32)
  const sql = `INSERT INTO email_tokens(user_id, purpose, token_hash, expires_at) VALUES ($1,$2,$3, now() + ($4 || ' milliseconds')::interval)`
  const args = [userId, purpose, hashSecret(raw), String(ttlMs)]
  if (t) await t.rows(sql, args)
  else await query(sql, args)
  return raw
}

async function consumeToken(raw: string, purpose: 'verify' | 'reset'): Promise<string | null> {
  const row = await one<{ id: string; user_id: string }>(
    `UPDATE email_tokens SET consumed_at = now()
      WHERE id = (SELECT id FROM email_tokens WHERE token_hash = $1 AND purpose = $2 AND consumed_at IS NULL AND expires_at > now() LIMIT 1)
      RETURNING id, user_id`,
    [hashSecret(raw), purpose],
  )
  return row?.user_id ?? null
}

export async function sendVerification(user: Pick<UserRow, 'id' | 'email' | 'name'>): Promise<void> {
  await query(`UPDATE email_tokens SET consumed_at = now() WHERE user_id = $1 AND purpose = 'verify' AND consumed_at IS NULL`, [user.id])
  const raw = await issueToken(user.id, 'verify', DAY)
  const link = absUrl(`/verify?token=${raw}`)
  await sendMail(user.email, 'Verify your email for Sentinel', `Hi ${user.name},\n\nConfirm your email address to create API keys and webhooks, and to invite teammates:\n${link}\n\nThe link works once and expires in 24 hours.`, link)
}

export async function verifyEmail(raw: string): Promise<boolean> {
  const uid = await consumeToken(raw, 'verify')
  if (!uid) return false
  await query('UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1', [uid])
  await query(`INSERT INTO checklist_items(user_id, item) VALUES ($1,'verify') ON CONFLICT DO NOTHING`, [uid])
  return true
}

// ----------------------------------------------------------------------------------------------- sign up

export interface SignUpInput { name: string; email: string; password: string; plan?: string | null }

export async function signUp(input: SignUpInput, ctx: ReqCtx = NO_CTX): Promise<{ userId: string; sessionToken: string }> {
  const rl = take(`signup:${ctx.ip}`, 0.2, 10)
  if (!rl.ok) throw new AppError('RATE_LIMITED', 'Too many sign-ups from this address. Try again later.', { retry_after: rl.retryAfterSec })
  const email = emailSchema.safeParse(input.email)
  if (!email.success) throw new AppError('BAD_REQUEST', 'Enter a valid email address.')
  // The name is optional (PROMPT 3.1): without one the part of the address before the @ stands in.
  const name = nameSchema.safeParse(input.name.trim() || email.data.split('@')[0]!.slice(0, 100))
  if (!name.success) throw new AppError('BAD_REQUEST', name.error.issues[0]!.message)
  const prob = passwordProblem(input.password)
  if (prob) throw new AppError('BAD_REQUEST', prob)
  const pw = await hashPassword(input.password)
  const plan = isPlanId(input.plan) ? input.plan : null
  const res = await tx(async (t) => {
    if (await t.one('SELECT 1 AS x FROM users WHERE email = $1', [email.data])) throw new AppError('CONFLICT', 'An account with this email already exists. Log in instead.')
    const u = (await t.one<UserRow>(
      `INSERT INTO users(email, name, password_hash, signup_plan) VALUES ($1,$2,$3,$4) RETURNING *`,
      [email.data, name.data, pw, plan],
    ))!
    const wsName = `${name.data.split(/\s+/)[0]}'s workspace`
    const ws = (await t.one<{ id: string }>(
      `INSERT INTO workspaces(name, slug, owner_id) VALUES ($1,$2,$3) RETURNING id`,
      [wsName, await uniqueSlug(t, wsName), u.id],
    ))!
    await t.rows(`INSERT INTO memberships(workspace_id, user_id, role) VALUES ($1,$2,'owner')`, [ws.id, u.id])
    await t.rows(`INSERT INTO subscriptions(workspace_id, plan) VALUES ($1,'free')`, [ws.id])
    return { u, wsId: ws.id }
  })
  await sendVerification(res.u)
  const s = await createSession(res.u.id, ctx)
  await audit({ workspaceId: res.wsId, actorType: 'user', actorId: res.u.id, actorLabel: res.u.email, action: 'account.signup', ip: ctx.ip, metadata: { plan } })
  return { userId: res.u.id, sessionToken: s.token }
}

// ------------------------------------------------------------------------------------------------ sessions

export async function createSession(userId: string, ctx: ReqCtx, opts: { mfaPending?: boolean } = {}): Promise<{ token: string; expiresAt: Date }> {
  const token = randomToken(32)
  const now = Date.now()
  const expiresAt = new Date(now + (opts.mfaPending ? 15 * 60_000 : SESSION_IDLE_MS))
  await query(
    `INSERT INTO sessions(user_id, token_hash, mfa_pending, ip, user_agent, expires_at, absolute_expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [userId, hashSecret(token), !!opts.mfaPending, ctx.ip, ctx.ua.slice(0, 300), expiresAt, new Date(now + SESSION_ABSOLUTE_MS)],
  )
  if (!opts.mfaPending) await query('UPDATE users SET last_auth_at = now() WHERE id = $1', [userId])
  return { token, expiresAt }
}

export interface SessionInfo { id: string; mfaPending: boolean; user: UserRow }

export async function resolveSession(token: string | undefined): Promise<SessionInfo | null> {
  if (!token) return null
  const row = await one<{ sid: string; mfa_pending: boolean; last_seen_at: Date; absolute_expires_at: Date } & UserRow>(
    `SELECT s.id AS sid, s.mfa_pending, s.last_seen_at, s.absolute_expires_at, u.*
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND s.absolute_expires_at > now()`,
    [hashSecret(token)],
  )
  if (!row) return null
  if (row.status !== 'active') return null
  if (!row.mfa_pending && Date.now() - row.last_seen_at.getTime() > 5 * 60_000) {
    await query(
      `UPDATE sessions SET last_seen_at = now(), expires_at = LEAST(now() + interval '30 days', absolute_expires_at) WHERE id = $1`,
      [row.sid],
    )
  }
  const { sid, mfa_pending, last_seen_at: _l, absolute_expires_at: _a, ...user } = row
  return { id: sid, mfaPending: mfa_pending, user: user as UserRow }
}

export async function revokeSession(sessionId: string, userId: string): Promise<void> {
  await query('UPDATE sessions SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL', [sessionId, userId])
}
export async function revokeOtherSessions(userId: string, keepId: string): Promise<number> {
  return (await query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND id <> $2 AND revoked_at IS NULL RETURNING id', [userId, keepId])).length
}
export async function revokeAllSessions(userId: string): Promise<void> {
  await query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId])
}
export async function listSessions(userId: string) {
  return query<{ id: string; ip: string; user_agent: string; created_at: Date; last_seen_at: Date }>(
    `SELECT id, ip, user_agent, created_at, last_seen_at FROM sessions
      WHERE user_id = $1 AND revoked_at IS NULL AND mfa_pending = false AND expires_at > now() ORDER BY last_seen_at DESC`,
    [userId],
  )
}
export async function revokeByToken(token: string): Promise<void> {
  await query('UPDATE sessions SET revoked_at = now() WHERE token_hash = $1', [hashSecret(token)])
}

// -------------------------------------------------------------------------------------------------- log in

export type LoginResult =
  | { kind: 'ok'; token: string; user: UserRow }
  | { kind: 'mfa'; token: string; user: UserRow }
  | { kind: 'reactivate'; user: UserRow }

const BAD_LOGIN = 'Email or password is incorrect.'
const DUMMY_HASH = '$argon2id$v=19$m=4096,t=1,p=1$c29tZXNhbHRzb21lc2FsdA$6W0z8mYQ0tTqf9mH3o0mJ5k1Jt0xvY5sVgZ3Tn2m0c4'

export async function logIn(emailIn: string, password: string, ctx: ReqCtx = NO_CTX, opts: { reactivate?: boolean } = {}): Promise<LoginResult> {
  const email = emailSchema.safeParse(emailIn)
  if (!email.success) throw new AppError('UNAUTHENTICATED', BAD_LOGIN)
  const rl = take(`login:${ctx.ip}`, 1, 20)
  if (!rl.ok) throw new AppError('RATE_LIMITED', 'Too many attempts. Wait a moment and try again.', { retry_after: rl.retryAfterSec })
  const user = await one<UserRow>('SELECT * FROM users WHERE email = $1', [email.data])
  if (!user) {
    await checkPassword(DUMMY_HASH, password) // keep timing similar
    throw new AppError('UNAUTHENTICATED', BAD_LOGIN)
  }
  if (user.locked_until && user.locked_until.getTime() > Date.now()) {
    throw new AppError('RATE_LIMITED', 'Too many failed attempts. Try again in a few minutes, or reset your password.', {
      retry_after: Math.ceil((user.locked_until.getTime() - Date.now()) / 1000),
    })
  }
  if (!(await checkPassword(user.password_hash, password))) {
    const fails = user.failed_logins + 1
    const lock = fails >= 5 ? new Date(Date.now() + Math.min(15, 2 ** (fails - 5)) * 60_000) : null
    await query('UPDATE users SET failed_logins = $2, locked_until = $3 WHERE id = $1', [user.id, fails, lock])
    throw new AppError('UNAUTHENTICATED', BAD_LOGIN)
  }
  await query('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = $1', [user.id])
  if (user.status !== 'active') {
    if (!opts.reactivate) return { kind: 'reactivate', user }
    await query(`UPDATE users SET status = 'active', deactivated_at = NULL, delete_requested_at = NULL WHERE id = $1`, [user.id])
    user.status = 'active'
    await audit({ workspaceId: null, actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'account.reactivate', ip: ctx.ip })
  }
  if (user.totp_enabled || user.email_otp_enabled) {
    const s = await createSession(user.id, ctx, { mfaPending: true })
    return { kind: 'mfa', token: s.token, user }
  }
  const s = await createSession(user.id, ctx)
  return { kind: 'ok', token: s.token, user }
}

// ------------------------------------------------------------------------------------------ password reset

export async function requestPasswordReset(emailIn: string, ctx: ReqCtx = NO_CTX): Promise<void> {
  const email = emailSchema.safeParse(emailIn)
  const rl = take(`reset:${ctx.ip}`, 0.1, 5)
  if (!rl.ok || !email.success) return // identical response either way
  const user = await one<UserRow>(`SELECT * FROM users WHERE email = $1 AND status = 'active'`, [email.data])
  if (!user) return
  const raw = await issueToken(user.id, 'reset', 30 * 60_000)
  const link = absUrl(`/reset?token=${raw}`)
  await sendMail(user.email, 'Reset your Sentinel password', `Use this link to choose a new password:\n${link}\n\nIt works once and expires in 30 minutes. If you did not ask for it, ignore this message.`, link)
}

export async function resetPassword(raw: string, newPassword: string, ctx: ReqCtx = NO_CTX): Promise<void> {
  const prob = passwordProblem(newPassword)
  if (prob) throw new AppError('BAD_REQUEST', prob)
  const open = await one<{ user_id: string }>(
    `SELECT user_id FROM email_tokens WHERE token_hash = $1 AND purpose = 'reset' AND consumed_at IS NULL AND expires_at > now()`,
    [hashSecret(raw)],
  )
  if (!open) throw new AppError('BAD_REQUEST', 'This reset link is invalid or has expired. Ask for a new one.')
  const uid = await consumeToken(raw, 'reset')
  if (!uid) throw new AppError('BAD_REQUEST', 'This reset link is invalid or has expired. Ask for a new one.')
  await query('UPDATE users SET password_hash = $2, failed_logins = 0, locked_until = NULL, last_auth_at = now() WHERE id = $1', [uid, await hashPassword(newPassword)])
  await revokeAllSessions(uid)
  const u = (await one<UserRow>('SELECT * FROM users WHERE id = $1', [uid]))!
  await sendMail(u.email, 'Your Sentinel password was changed', 'Your password was just reset and every session was signed out. If this was not you, reset it again and contact support.')
  await audit({ workspaceId: null, actorType: 'user', actorId: uid, actorLabel: u.email, action: 'account.password_reset', ip: ctx.ip })
}

export async function changePassword(user: UserRow, current: string, next: string, keepSessionId: string): Promise<void> {
  if (!(await checkPassword(user.password_hash, current))) throw new AppError('UNAUTHENTICATED', 'Current password is incorrect.')
  const prob = passwordProblem(next)
  if (prob) throw new AppError('BAD_REQUEST', prob)
  await query('UPDATE users SET password_hash = $2 WHERE id = $1', [user.id, await hashPassword(next)])
  await revokeOtherSessions(user.id, keepSessionId)
  await audit({ workspaceId: null, actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'account.password_change' })
}

export async function confirmPassword(user: UserRow, password: string): Promise<void> {
  if (!password || !(await checkPassword(user.password_hash, password))) throw new AppError('UNAUTHENTICATED', 'Password is incorrect.')
}

// ------------------------------------------------------------------------------------------------- two-factor

const totp = (secretBase32: string, email: string) =>
  new OTPAuth.TOTP({ issuer: 'Sentinel', label: email, algorithm: 'SHA1', digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(secretBase32) })

export function totpValid(secretBase32: string, email: string, code: string): boolean {
  return totp(secretBase32, email).validate({ token: code.replace(/\s/g, ''), window: 1 }) !== null
}

export async function beginTotpSetup(user: UserRow): Promise<{ secret: string; uri: string }> {
  const secret = new OTPAuth.Secret({ size: 20 }).base32
  await query('UPDATE users SET totp_secret_enc = $2, totp_enabled = false WHERE id = $1', [user.id, encrypt(secret)])
  return { secret, uri: totp(secret, user.email).toString() }
}

export function newRecoveryCodes(): string[] {
  return Array.from({ length: 10 }, () => {
    const h = randomBytes(5).toString('hex')
    return `${h.slice(0, 5)}-${h.slice(5)}`
  })
}
const normCode = (c: string) => c.trim().toLowerCase().replace(/[^a-f0-9]/g, '')

export async function confirmTotpSetup(user: UserRow, code: string): Promise<string[]> {
  const fresh = await one<UserRow>('SELECT * FROM users WHERE id = $1', [user.id])
  if (!fresh?.totp_secret_enc) throw new AppError('BAD_REQUEST', 'Start two-factor setup first.')
  if (!totpValid(decrypt(fresh.totp_secret_enc), user.email, code)) throw new AppError('BAD_REQUEST', 'That code is not right. Check the time on your device and try again.')
  const codes = newRecoveryCodes()
  await tx(async (t) => {
    await t.rows('UPDATE users SET totp_enabled = true WHERE id = $1', [user.id])
    await t.rows('DELETE FROM recovery_codes WHERE user_id = $1', [user.id])
    for (const c of codes) await t.rows('INSERT INTO recovery_codes(user_id, code_hash) VALUES ($1,$2)', [user.id, hashSecret(`rc:${user.id}:${normCode(c)}`)])
  })
  await audit({ workspaceId: null, actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'account.2fa_enabled' })
  return codes
}

export async function disableTotp(user: UserRow, password: string): Promise<void> {
  await confirmPassword(user, password)
  await tx(async (t) => {
    await t.rows('UPDATE users SET totp_enabled = false, totp_secret_enc = NULL WHERE id = $1', [user.id])
    await t.rows('DELETE FROM recovery_codes WHERE user_id = $1', [user.id])
  })
  await audit({ workspaceId: null, actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'account.2fa_disabled' })
}

export async function regenerateRecoveryCodes(user: UserRow, password: string): Promise<string[]> {
  await confirmPassword(user, password)
  if (!user.totp_enabled) throw new AppError('BAD_REQUEST', 'Turn on two-factor first.')
  const codes = newRecoveryCodes()
  await tx(async (t) => {
    await t.rows('DELETE FROM recovery_codes WHERE user_id = $1', [user.id])
    for (const c of codes) await t.rows('INSERT INTO recovery_codes(user_id, code_hash) VALUES ($1,$2)', [user.id, hashSecret(`rc:${user.id}:${normCode(c)}`)])
  })
  return codes
}

export async function recoveryCodesLeft(userId: string): Promise<number> {
  return Number((await one<{ n: number }>('SELECT count(*)::int AS n FROM recovery_codes WHERE user_id = $1 AND used_at IS NULL', [userId]))?.n ?? 0)
}

export async function setEmailOtp(user: UserRow, enabled: boolean, password: string): Promise<void> {
  await confirmPassword(user, password)
  if (enabled && !user.email_verified_at) throw new AppError('EMAIL_UNVERIFIED', 'Verify your email before using emailed codes.')
  await query('UPDATE users SET email_otp_enabled = $2 WHERE id = $1', [user.id, enabled])
}

export async function sendEmailOtp(user: UserRow): Promise<void> {
  const rl = take(`otp:${user.id}`, 0.05, 3)
  if (!rl.ok) throw new AppError('RATE_LIMITED', 'Wait a minute before asking for another code.', { retry_after: rl.retryAfterSec })
  await query(`UPDATE email_tokens SET consumed_at = now() WHERE user_id = $1 AND purpose = 'otp' AND consumed_at IS NULL`, [user.id])
  const code = sixDigits()
  await query(`INSERT INTO email_tokens(user_id, purpose, token_hash, expires_at) VALUES ($1,'otp',$2, now() + interval '10 minutes')`, [user.id, hashSecret(`otp:${user.id}:${code}`)])
  await sendMail(user.email, 'Your Sentinel sign-in code', `Your sign-in code is ${code}. It expires in 10 minutes.`)
}

/** Second step of login: accepts an authenticator code, an emailed code, or a recovery code. Promotes the pending session. */
export async function completeMfa(sessionId: string, user: UserRow, codeIn: string): Promise<boolean> {
  const rl = take(`mfa:${user.id}`, 0.2, 8)
  if (!rl.ok) throw new AppError('RATE_LIMITED', 'Too many attempts. Wait a moment.', { retry_after: rl.retryAfterSec })
  const code = codeIn.trim()
  let ok = false
  if (/^\d{6}$/.test(code.replace(/\s/g, ''))) {
    const digits = code.replace(/\s/g, '')
    if (user.totp_enabled && user.totp_secret_enc && totpValid(decrypt(user.totp_secret_enc), user.email, digits)) ok = true
    if (!ok && user.email_otp_enabled) {
      const tok = await one<{ id: string; token_hash: string; attempts: number }>(
        `SELECT id, token_hash, attempts FROM email_tokens WHERE user_id = $1 AND purpose = 'otp' AND consumed_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`,
        [user.id],
      )
      if (tok && tok.attempts < 5) {
        if (safeEqual(tok.token_hash, hashSecret(`otp:${user.id}:${digits}`))) {
          await query('UPDATE email_tokens SET consumed_at = now() WHERE id = $1', [tok.id])
          ok = true
        } else await query('UPDATE email_tokens SET attempts = attempts + 1 WHERE id = $1', [tok.id])
      }
    }
  } else if (normCode(code).length === 10) {
    const used = await one(
      `UPDATE recovery_codes SET used_at = now() WHERE id = (SELECT id FROM recovery_codes WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL LIMIT 1) RETURNING id`,
      [user.id, hashSecret(`rc:${user.id}:${normCode(code)}`)],
    )
    ok = !!used
  }
  if (!ok) return false
  await query(
    `UPDATE sessions SET mfa_pending = false, expires_at = now() + interval '30 days' WHERE id = $1`,
    [sessionId],
  )
  await query('UPDATE users SET last_auth_at = now() WHERE id = $1', [user.id])
  return true
}

// ------------------------------------------------------------------------------------------- profile etc.

export interface ProfilePatch { name?: string; locale?: string; timezone?: string; theme?: 'system' | 'light' | 'dark'; org_name?: string; role_title?: string; use_case?: string; notif_prefs?: Record<string, boolean> }

export async function updateProfile(userId: string, p: ProfilePatch): Promise<void> {
  const parsed = z.object({
    name: nameSchema.optional(),
    locale: z.enum(['en', 'de', 'fr', 'es', 'hi']).optional(),
    timezone: z.string().min(1).max(60).refine((tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true } catch { return false } }, 'Unknown time zone').optional(),
    theme: z.enum(['system', 'light', 'dark']).optional(),
    org_name: z.string().trim().max(100).optional(),
    role_title: z.string().trim().max(60).optional(),
    use_case: z.enum(['investor', 'student', 'developer', '']).optional(),
    notif_prefs: z.record(z.string(), z.boolean()).optional(),
  }).safeParse(p)
  if (!parsed.success) throw new AppError('BAD_REQUEST', parsed.error.issues[0]!.message)
  const sets: string[] = []
  const vals: unknown[] = [userId]
  for (const [k, v] of Object.entries(parsed.data)) {
    if (v === undefined) continue
    vals.push(k === 'notif_prefs' ? JSON.stringify(v) : v)
    sets.push(`${k} = $${vals.length}${k === 'notif_prefs' ? '::jsonb' : ''}`)
  }
  if (sets.length) await query(`UPDATE users SET ${sets.join(', ')} WHERE id = $1`, vals)
}

// ------------------------------------------------------------------------------------------ lifecycle

export async function deactivateAccount(user: UserRow, password: string, ctx: ReqCtx = NO_CTX): Promise<void> {
  await confirmPassword(user, password)
  await query(`UPDATE users SET status = 'deactivated', deactivated_at = now() WHERE id = $1`, [user.id])
  await revokeAllSessions(user.id)
  await audit({ workspaceId: null, actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'account.deactivate', ip: ctx.ip })
}

/**
 * Permanent deletion (PROMPT: "permanently removes portfolios, snapshots, limits and keys; cannot be undone"). Needs the password again.
 * Deleting the user cascades to the workspaces it owns and everything inside them.
 */
export async function deleteAccount(user: UserRow, password: string, ctx: ReqCtx = NO_CTX): Promise<void> {
  await confirmPassword(user, password)
  await sendMail(user.email, 'Your Sentinel account was deleted', 'Your account, the workspaces you owned, their portfolios, snapshots, limits and API keys were removed permanently.')
  await audit({ workspaceId: null, actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'account.delete', ip: ctx.ip })
  await query('DELETE FROM users WHERE id = $1', [user.id])
}

/** Remove accounts that stayed deactivated for 90 days, and old tokens and sessions. `now` is injectable for tests. */
export async function lifecycleSweep(now = new Date()): Promise<{ purgedDeactivated: number }> {
  const deact = await query<{ id: string }>(
    `DELETE FROM users WHERE status = 'deactivated' AND deactivated_at + interval '90 days' <= $1 RETURNING id`,
    [now],
  )
  await query(`DELETE FROM email_tokens WHERE expires_at < $1::timestamptz - interval '7 days'`, [now])
  await query(`DELETE FROM sessions WHERE expires_at < $1::timestamptz - interval '7 days'`, [now])
  return { purgedDeactivated: deact.length }
}

// ------------------------------------------------------------------------------------------- simulated OAuth (code + PKCE)

export type OAuthProvider = 'google' | 'github'
export const isOAuthProvider = (s: string): s is OAuthProvider => s === 'google' || s === 'github'

/** S256 code challenge for a verifier (RFC 7636). */
export const pkceChallenge = (verifier: string): string => createHash('sha256').update(verifier).digest('base64url')

/**
 * The simulated provider's authorisation endpoint: it issues a one-time code bound to the PKCE challenge and the state it was started with.
 * Nothing leaves this server. The email typed on the simulated consent screen counts as verified, as a real provider's would.
 */
export async function issueOAuthCode(provider: OAuthProvider, state: string, challenge: string, emailIn: string, nameIn: string): Promise<string> {
  const email = emailSchema.safeParse(emailIn)
  if (!email.success) throw new AppError('BAD_REQUEST', 'Enter a valid email address.')
  if (!/^[A-Za-z0-9_-]{20,128}$/.test(state) || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) throw new AppError('BAD_REQUEST', 'This sign-in request is not valid. Start again from the login page.')
  const code = randomToken(24)
  await query(
    `INSERT INTO oauth_codes(code_hash, provider, state, code_challenge, email, name, expires_at) VALUES ($1,$2,$3,$4,$5,$6, now() + interval '5 minutes')`,
    [hashSecret(code), provider, state, challenge, email.data, nameIn.trim().slice(0, 100)],
  )
  return code
}

/** The token endpoint: the code is spent once, only with the verifier whose hash is the stored challenge, and only for the state that started the flow. */
export async function redeemOAuthCode(provider: OAuthProvider, code: string, state: string, verifier: string): Promise<{ email: string; name: string }> {
  const bad = new AppError('BAD_REQUEST', 'The sign-in could not be completed. Start again from the login page.')
  if (!code || !verifier) throw bad
  const row = await one<{ id: string; provider: string; state: string; code_challenge: string; email: string; name: string }>(
    `UPDATE oauth_codes SET consumed_at = now() WHERE code_hash = $1 AND consumed_at IS NULL AND expires_at > now() RETURNING id, provider, state, code_challenge, email, name`,
    [hashSecret(code)],
  )
  if (!row || row.provider !== provider || !safeEqual(row.state, state) || !safeEqual(row.code_challenge, pkceChallenge(verifier))) throw bad
  return { email: row.email, name: row.name }
}

/**
 * Sign in with a provider account. A linked account signs in; otherwise an existing account with the same (provider-verified) email is linked and
 * marked verified; otherwise a new account and workspace are created. Provider users have no usable password until they set one with Reset.
 */
export async function oauthSignIn(provider: OAuthProvider, email: string, name: string, ctx: ReqCtx = NO_CTX): Promise<{ kind: 'ok' | 'mfa'; token: string; user: UserRow; created: boolean } | { kind: 'reactivate'; user: UserRow }> {
  const subject = `sim:${provider}:${email}`
  const res = await tx(async (t) => {
    let created = false
    let user = await t.one<UserRow>('SELECT u.* FROM oauth_accounts o JOIN users u ON u.id = o.user_id WHERE o.provider = $1 AND o.subject = $2', [provider, subject])
    if (!user) user = await t.one<UserRow>('SELECT * FROM users WHERE email = $1', [email])
    if (!user) {
      created = true
      user = (await t.one<UserRow>(
        `INSERT INTO users(email, name, password_hash, email_verified_at) VALUES ($1,$2,$3, now()) RETURNING *`,
        [email, name || email.split('@')[0]!, `!oauth:${randomToken(24)}`], // not an argon2 hash: password login can never match it
      ))!
      const wsName = `${user.name.split(/\s+/)[0]}'s workspace`
      const ws = (await t.one<{ id: string }>(`INSERT INTO workspaces(name, slug, owner_id) VALUES ($1,$2,$3) RETURNING id`, [wsName, await uniqueSlug(t, wsName), user.id]))!
      await t.rows(`INSERT INTO memberships(workspace_id, user_id, role) VALUES ($1,$2,'owner')`, [ws.id, user.id])
      await t.rows(`INSERT INTO subscriptions(workspace_id, plan) VALUES ($1,'free')`, [ws.id])
    } else if (!user.email_verified_at) {
      await t.rows('UPDATE users SET email_verified_at = now() WHERE id = $1', [user.id])
      user.email_verified_at = new Date()
    }
    await t.rows('INSERT INTO oauth_accounts(provider, subject, user_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [provider, subject, user.id])
    await t.rows(`INSERT INTO checklist_items(user_id, item) SELECT $1,'verify' ON CONFLICT DO NOTHING`, [user.id])
    return { user, created }
  })
  const user = res.user
  if (user.status !== 'active') return { kind: 'reactivate', user }
  await audit({ workspaceId: null, actorType: 'user', actorId: user.id, actorLabel: user.email, action: res.created ? 'account.signup_oauth' : 'account.login_oauth', ip: ctx.ip, metadata: { provider } })
  if (user.totp_enabled || user.email_otp_enabled) return { kind: 'mfa', token: (await createSession(user.id, ctx, { mfaPending: true })).token, user, created: res.created }
  return { kind: 'ok', token: (await createSession(user.id, ctx)).token, user, created: res.created }
}

export const listOauthAccounts = (userId: string) =>
  query<{ provider: string; created_at: Date }>('SELECT provider, created_at FROM oauth_accounts WHERE user_id = $1 ORDER BY created_at', [userId])
