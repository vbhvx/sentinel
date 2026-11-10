import { randomBytes } from 'node:crypto'
import { route } from '@/server/api'
import { AppError } from '@/server/errors'
import { isOAuthProvider, pkceChallenge } from '@/server/identity'
import { env } from '@/server/env'
import { safeNext } from '@/server/session'

export const dynamic = 'force-dynamic'
const OAUTH_COOKIES = { state: 'sentinel_oauth_state', verifier: 'sentinel_oauth_verifier', next: 'sentinel_oauth_next' } as const

/**
 * Step 1 of the authorisation code flow with PKCE: make a state and a code verifier, keep them in short-lived httpOnly cookies, and send the browser to
 * the (simulated) provider with the state and the S256 challenge. Only available while the simulated providers are on.
 */
export const GET = route<{ provider: string }>(async (c) => {
  if (env().DEV_MAILBOX !== '1' || !isOAuthProvider(c.params.provider)) throw new AppError('NOT_FOUND', 'Sign-in with this provider is not configured.')
  const state = randomBytes(24).toString('base64url')
  const verifier = randomBytes(32).toString('base64url')
  const secure = env().NODE_ENV === 'production' ? '; Secure' : ''
  const cookie = (k: string, v: string) => `${k}=${v}; Path=/; Max-Age=600; HttpOnly; SameSite=Lax${secure}`
  const to = `/dev/oauth/${c.params.provider}?${new URLSearchParams({ state, code_challenge: pkceChallenge(verifier), code_challenge_method: 'S256' })}`
  const h = new Headers({ location: to, 'cache-control': 'no-store' })
  h.append('set-cookie', cookie(OAUTH_COOKIES.state, state))
  h.append('set-cookie', cookie(OAUTH_COOKIES.verifier, verifier))
  h.append('set-cookie', cookie(OAUTH_COOKIES.next, encodeURIComponent(safeNext(c.url.searchParams.get('next'), ''))))
  return new Response(null, { status: 302, headers: h })
}, { perm: 'public' })
