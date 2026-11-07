import 'server-only'
import { cache } from 'react'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { clientIp } from './clientip'
import { env } from './env'
import { resolveSession } from './identity'
import type { SessionInfo, UserRow } from './identity'
import { listWorkspaces } from './workspaces'
import type { WorkspaceRow } from './workspaces'
import type { Role } from '@/lib/plans'

export { SESSION_COOKIE, WORKSPACE_COOKIE } from './session-names'
import { SESSION_COOKIE, WORKSPACE_COOKIE } from './session-names'

export const cookieOpts = (expires?: Date) => ({
  httpOnly: true, sameSite: 'lax' as const, path: '/', secure: env().NODE_ENV === 'production', ...(expires ? { expires } : {}),
})

export async function setSessionCookie(token: string, expires: Date): Promise<void> {
  ;(await cookies()).set(SESSION_COOKIE, token, cookieOpts(expires))
}
export async function clearSessionCookie(): Promise<void> {
  const c = await cookies()
  c.delete(SESSION_COOKIE)
  c.delete(WORKSPACE_COOKIE)
}
export async function setWorkspaceCookie(id: string): Promise<void> {
  ;(await cookies()).set(WORKSPACE_COOKIE, id, { ...cookieOpts(new Date(Date.now() + 365 * 86_400_000)), httpOnly: true })
}

export const getSession = cache(async (): Promise<SessionInfo | null> => resolveSession((await cookies()).get(SESSION_COOKIE)?.value))

export async function requestContext(): Promise<{ ip: string; ua: string }> {
  const h = await headers()
  return { ip: clientIp(h.get('x-forwarded-for'), env().TRUSTED_PROXY_HOPS), ua: h.get('user-agent') ?? '' }
}

export async function currentPath(): Promise<string> {
  return (await headers()).get('x-pathname') ?? '/'
}

/** Only same-origin relative paths survive: stops open redirects through ?next=. */
export function safeNext(next: string | null | undefined, fallback = '/'): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\') || /[\r\n]/.test(next)) return fallback
  return next
}

export interface Viewer {
  user: UserRow
  sessionId: string
  workspaces: Array<WorkspaceRow & { role: Role }>
  ws: WorkspaceRow & { role: Role }
}

export const APP_HOME = '/app'

/**
 * Gate for signed-in pages, in this order: login (and come back), pending 2FA, then unfinished onboarding (which redirects every page).
 * The workspace is the one in the workspace cookie when the user still belongs to it, otherwise their first.
 */
export async function requireViewer(opts: { allowUnfinishedOnboarding?: boolean } = {}): Promise<Viewer> {
  const s = await getSession()
  if (!s) redirect(`/login?next=${encodeURIComponent(await currentPath())}`)
  if (s.mfaPending) redirect('/verify-otp')
  if (!s.user.onboarding_done && !opts.allowUnfinishedOnboarding) redirect(`/onboarding/${Math.min(Math.max(s.user.onboarding_step, 1), 4)}`)
  const workspaces = await listWorkspaces(s.user.id)
  const wanted = (await cookies()).get(WORKSPACE_COOKIE)?.value
  const ws = workspaces.find((w) => w.id === wanted) ?? workspaces[0]
  if (!ws) redirect('/login')
  return { user: s.user, sessionId: s.id, workspaces, ws }
}

/** Where a signed-in person starts: the dashboard, or onboarding while it is unfinished. Null when nobody is signed in. */
export async function signedInHome(): Promise<string | null> {
  const s = await getSession()
  if (!s || s.mfaPending) return null
  return s.user.onboarding_done ? APP_HOME : '/onboarding'
}

export async function redirectIfSignedIn(): Promise<void> {
  const home = await signedInHome()
  if (home) redirect(home)
}
