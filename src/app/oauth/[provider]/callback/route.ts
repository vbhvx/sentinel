import { cookies } from 'next/headers'
import { route } from '@/server/api'
import { safeEqual } from '@/server/crypto'
import { AppError } from '@/server/errors'
import { isOAuthProvider, oauthSignIn, redeemOAuthCode } from '@/server/identity'
import { env } from '@/server/env'
import { safeNext } from '@/server/session'
import { SESSION_COOKIE } from '@/server/session-names'

export const dynamic = 'force-dynamic'

/** A redirect that sets and clears cookies through explicit Set-Cookie headers (the route wrapper owns the Response, so cookies() is not used). */
function go(to: string, session?: { token: string; expires: Date }): Response {
  const h = new Headers({ location: to, 'cache-control': 'no-store' })
  const secure = env().NODE_ENV === 'production' ? '; Secure' : ''
  for (const k of ['sentinel_oauth_state', 'sentinel_oauth_verifier', 'sentinel_oauth_next']) h.append('set-cookie', `${k}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`)
  if (session) h.append('set-cookie', `${SESSION_COOKIE}=${session.token}; Path=/; Expires=${session.expires.toUTCString()}; HttpOnly; SameSite=Lax${secure}`)
  return new Response(null, { status: 302, headers: h })
}

/** Step 3: the provider sent the browser back with a code and the state. The code is redeemed with the verifier kept in the cookie (PKCE). */
export const GET = route<{ provider: string }>(async (c) => {
  const provider = c.params.provider
  if (!isOAuthProvider(provider)) throw new AppError('NOT_FOUND', 'Unknown provider.')
  const jar = await cookies()
  const state = jar.get('sentinel_oauth_state')?.value ?? ''
  const verifier = jar.get('sentinel_oauth_verifier')?.value ?? ''
  let next = ''
  try { next = safeNext(decodeURIComponent(jar.get('sentinel_oauth_next')?.value ?? ''), '') } catch {}
  const gotState = c.url.searchParams.get('state') ?? ''
  if (!state || !safeEqual(state, gotState)) return go('/login?oauth=state')
  let who: { email: string; name: string }
  try {
    who = await redeemOAuthCode(provider, c.url.searchParams.get('code') ?? '', state, verifier)
  } catch {
    return go('/login?oauth=failed')
  }
  const r = await oauthSignIn(provider, who.email, who.name, { ip: c.ip, ua: c.req.headers.get('user-agent') ?? '' })
  if (r.kind === 'reactivate') return go('/login?oauth=reactivate')
  if (r.kind === 'mfa') {
    return go(`/verify-otp${next ? `?next=${encodeURIComponent(next)}` : ''}`, { token: r.token, expires: new Date(Date.now() + 15 * 60_000) })
  }
  return go(next || (r.user.onboarding_done ? '/app' : '/onboarding'), { token: r.token, expires: new Date(Date.now() + 30 * 86_400_000) })
}, { perm: 'public' })
