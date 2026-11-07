import { randomUUID } from 'node:crypto'
import { authenticateKey } from './apikeys'
import { clientIp } from './clientip'
import { env } from './env'
import { AppError, problem } from './errors'
import { resolveSession } from './identity'
import { assertCan, assertScope, keyPrincipal, userPrincipal } from './principal'
import type { Principal } from './principal'
import { take } from './ratelimit'
import { SESSION_COOKIE, WORKSPACE_COOKIE } from './session-names'
import { listWorkspaces } from './workspaces'
import type { Scope } from '@/lib/plans'

export interface ApiCtx<P = Record<string, string>> {
  req: Request
  p: Principal
  params: P
  requestId: string
  url: URL
  ip: string
}

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }

export function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } })
}

function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin')
  if (!origin) return false
  const host = req.headers.get('host')
  try {
    const o = new URL(origin)
    return o.host === host || o.host === new URL(env().APP_URL).host
  } catch {
    return false
  }
}

function cookieValue(req: Request, name: string): string | undefined {
  const raw = req.headers.get('cookie')
  if (!raw) return undefined
  for (const part of raw.split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim())
  }
  return undefined
}

/** Client address: X-Forwarded-For is honoured only up to TRUSTED_PROXY_HOPS (see clientip.ts). */
export const requestIp = (req: Request): string => clientIp(req.headers.get('x-forwarded-for'), env().TRUSTED_PROXY_HOPS)

/** Bearer API key first; otherwise the browser session (same-origin only for anything that changes state). */
export async function authenticate(req: Request): Promise<Principal> {
  const auth = req.headers.get('authorization')
  if (auth) {
    const k = await authenticateKey(auth)
    if (!k) throw new AppError('UNAUTHENTICATED', 'The API key is missing, revoked or invalid.')
    return keyPrincipal(k)
  }
  const s = await resolveSession(cookieValue(req, SESSION_COOKIE))
  if (!s || s.mfaPending) throw new AppError('UNAUTHENTICATED', 'Send an API key as "Authorization: Bearer snk_..." or sign in.')
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !sameOrigin(req)) throw new AppError('FORBIDDEN', 'Cross-site request refused.')
  const wsId = cookieValue(req, WORKSPACE_COOKIE)
  const all = await listWorkspaces(s.user.id)
  const w = all.find((x) => x.id === wsId) ?? all[0]
  if (!w) throw new AppError('FORBIDDEN', 'No workspace.')
  return userPrincipal(s.user, w.id, w.role)
}

type Handler<P> = (c: ApiCtx<P>) => Promise<Response | { status?: number; body: unknown } | unknown>

/**
 * What a route needs. `public` needs nothing. `read` is any member, or a key holding the route's scope. `edit` is an analyst or above (a key only with
 * its declared scope). `ack` (acknowledge and resolve alerts), `manage` (members, keys, webhooks, portfolio deletion) and `owner` are for signed-in
 * members of that role; API keys never get them.
 */
export const PERMS = ['public', 'read', 'edit', 'ack', 'manage', 'owner'] as const
export type RoutePerm = (typeof PERMS)[number]

/** Every wrapped route names the permission it needs. The route-walk test fails on a handler without one. */
export type RouteHandler = ((req: Request, ctx: { params: Promise<any> }) => Promise<Response>) & { perm: RoutePerm; scope?: Scope }

/** Wrap a route handler: request id, authentication, the declared permission, key scope, a rate limit and problem+json errors. */
export function route<P = Record<string, string>>(handler: Handler<P>, opts: { perm: RoutePerm; scope?: Scope }): RouteHandler {
  const fn = async (req: Request, ctx: { params: Promise<P> }): Promise<Response> => {
    const requestId = req.headers.get('x-request-id') ?? `req_${randomUUID().slice(0, 12)}`
    const ip = requestIp(req)
    try {
      const params = await ctx.params
      const write = !['GET', 'HEAD', 'OPTIONS'].includes(req.method)
      let p: Principal | null = null
      if (opts.perm !== 'public') {
        p = await authenticate(req)
        if (p.type === 'api_key') {
          if (!opts.scope || (opts.perm !== 'read' && opts.perm !== 'edit')) throw new AppError('FORBIDDEN', 'API keys cannot do that; use a signed-in session.')
          assertScope(p, opts.scope)
        } else if (opts.perm !== 'read') assertCan(p, opts.perm)
      }
      // When the client address is unknown (no trusted proxy) every anonymous caller shares one bucket, so it gets a larger allowance.
      const lim = p
        ? (write ? take(`api:w:${p.type}:${p.id}`, 5, 10) : take(`api:r:${p.type}:${p.id}`, 20, 40)) // 5 writes/s, 20 reads/s
        : take(`anon:${write ? 'w' : 'r'}:${ip}`, ip === 'unknown' ? 20 : 2, ip === 'unknown' ? 200 : 20)
      const limitHeaders = { 'ratelimit-limit': String(lim.limit), 'ratelimit-remaining': String(lim.remaining) }
      if (!lim.ok) throw new AppError('RATE_LIMITED', 'Too many requests.', { retry_after: lim.retryAfterSec })
      const out = await handler({ req, p: p as Principal, params, requestId, url: new URL(req.url), ip })
      if (out instanceof Response) {
        out.headers.set('x-request-id', requestId)
        for (const [k, v] of Object.entries(limitHeaders)) out.headers.set(k, v)
        return out
      }
      const o = out as { status?: number; body?: unknown } | undefined
      const isEnvelope = o && typeof o === 'object' && 'body' in o && Object.keys(o).every((k) => k === 'status' || k === 'body')
      return json(isEnvelope ? o.body : out, isEnvelope ? (o.status ?? 200) : 200, { 'x-request-id': requestId, ...limitHeaders })
    } catch (e) {
      const { status, body } = problem(e, requestId)
      if (status === 500) console.error(JSON.stringify({ level: 'error', request_id: requestId, msg: (e as Error).message }))
      const retry: Record<string, string> = e instanceof AppError && typeof e.extra.retry_after === 'number' ? { 'retry-after': String(e.extra.retry_after) } : {}
      return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, 'content-type': 'application/problem+json; charset=utf-8', 'x-request-id': requestId, ...retry } })
    }
  }
  return Object.assign(fn, { perm: opts.perm, scope: opts.scope })
}

export async function readJson(req: Request, maxBytes = 256 * 1024): Promise<unknown> {
  const tooBig = () => new AppError('PAYLOAD_TOO_LARGE', `Request body is larger than ${Math.round(maxBytes / 1024)} KB.`)
  const len = Number(req.headers.get('content-length') ?? 0)
  if (len > maxBytes) throw tooBig()
  const text = await req.text()
  if (text.length > maxBytes) throw tooBig()
  if (!text.trim()) return {}
  try {
    return JSON.parse(text)
  } catch {
    throw new AppError('BAD_REQUEST', 'Body must be valid JSON.')
  }
}

