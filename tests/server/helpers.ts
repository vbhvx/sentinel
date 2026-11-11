import { randomUUID } from 'node:crypto'
import { one, query } from '@/server/db'
import { logIn, signUp, verifyEmail } from '@/server/identity'
import type { UserRow } from '@/server/identity'
import { userPrincipal } from '@/server/principal'
import type { Principal } from '@/server/principal'
import { resetLimits } from '@/server/ratelimit'
import { listWorkspaces } from '@/server/workspaces'
import { latestMail } from '@/server/mail'
import { createPortfolio } from '@/server/portfolios'
import type { PortfolioRow } from '@/server/portfolios'
import { createApiKey } from '@/server/apikeys'
import { addDays, sampleDay1, sampleDay2, todayDate } from '@/risk/sample'
import { putSnapshot } from '@/server/snapshots'
import { createLimit } from '@/server/limits'

export const PASSWORD = 'correct horse battery staple 42'
export const ctx = { ip: '127.0.0.1', ua: 'vitest' }

export async function mkUser(opts: { verified?: boolean; name?: string; plan?: string } = {}) {
  resetLimits()
  const email = `u-${randomUUID().slice(0, 8)}@example.test`
  const { userId } = await signUp({ name: opts.name ?? 'Test User', email, password: PASSWORD, plan: opts.plan }, ctx)
  if (opts.verified !== false) {
    const mail = await latestMail(email)
    await verifyEmail(new URL(mail!.link!).searchParams.get('token')!)
  }
  await query('UPDATE users SET onboarding_done = true, onboarding_step = 4 WHERE id = $1', [userId])
  const user = (await one<UserRow>('SELECT * FROM users WHERE id = $1', [userId]))!
  const [ws] = await listWorkspaces(userId)
  return { user, email, ws: ws!, owner: userPrincipal(user, ws!.id, 'owner') }
}

export async function addMember(owner: Principal, role: 'admin' | 'analyst' | 'viewer') {
  const m = await mkUser()
  await query('INSERT INTO memberships(workspace_id, user_id, role) VALUES ($1,$2,$3)', [owner.workspaceId, m.user.id, role])
  return { ...m, principal: userPrincipal(m.user, owner.workspaceId, role) }
}

/** A user with a workspace and a portfolio. */
export async function mkStack(opts: { name?: string; allowShort?: boolean } = {}) {
  const u = await mkUser()
  const pf: PortfolioRow = await createPortfolio(u.owner, { name: opts.name ?? 'Main', allow_short: opts.allowShort ?? false })
  return { ...u, pf }
}

export async function mkKey(u: Awaited<ReturnType<typeof mkUser>>, scopes: string[] = ['snapshot:write', 'risk:read', 'alert:read']) {
  const k = await createApiKey(u.user, u.ws.id, 'test key', scopes, PASSWORD)
  return k.key
}

export const yesterday = () => addDays(todayDate(), -1)
export const today = () => todayDate()

/** Day 1 sample (ACME 14%), a 15% position limit, then day 2 (ACME 19%): the breach of journey 3. */
export async function breachScenario(u: Awaited<ReturnType<typeof mkStack>>) {
  await putSnapshot(u.owner, u.pf.id, yesterday(), sampleDay1(), 'ui')
  const lim = await createLimit(u.owner, u.pf.id, { metric: 'max_position_weight', operator: '<=', threshold: 0.15, severity: 'WARN' })
  const put = await putSnapshot(u.owner, u.pf.id, today(), sampleDay2(), 'ui')
  return { lim, put }
}

export { logIn }

/** A real session for the user, as the cookie header a browser would send (workspace chosen by id). */
export async function sessionCookie(userId: string, workspaceId?: string): Promise<string> {
  const { createSession } = await import('@/server/identity')
  const { SESSION_COOKIE, WORKSPACE_COOKIE } = await import('@/server/session-names')
  const s = await createSession(userId, ctx)
  return `${SESSION_COOKIE}=${s.token}${workspaceId ? `; ${WORKSPACE_COOKIE}=${workspaceId}` : ''}`
}
