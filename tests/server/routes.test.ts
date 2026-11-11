import { readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { PERMS } from '@/server/api'
import type { RoutePerm } from '@/server/api'
import { resetLimits } from '@/server/ratelimit'
import type { Role, Scope } from '@/lib/plans'
import { SCOPES } from '@/lib/plans'
import { addMember, mkKey, mkUser, sessionCookie } from './helpers'

const APP = join(process.cwd(), 'src', 'app')
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']

/** Routes that do not use route(): each says why it may be reached without a session or key. Anything not here must declare a permission. */
const OPEN: Record<string, string> = {
  'api/internal/worker/route.ts:POST': 'own check: bearer INTERNAL_JOB_TOKEN compared in constant time, 404 while no token is configured',
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (name === 'route.ts') out.push(relative(APP, p).split(sep).join('/'))
  }
  return out
}

const files = walk(APP).sort()

function paramsFor(file: string): Record<string, string> {
  const o: Record<string, string> = {}
  for (const m of file.matchAll(/\[(\w+)\]/g)) o[m[1]!] = m[1] === 'provider' ? 'google' : m[1] === 'date' ? '2026-01-02' : 'x'
  return o
}

type Mod = Record<string, ((req: Request, ctx: { params: Promise<unknown> }) => Promise<Response>) & { perm?: RoutePerm; scope?: Scope }>
const load = async (file: string): Promise<Mod> => (await import(/* @vite-ignore */ join(APP, file))) as Mod

const call = (h: Mod[string], file: string, method: string, headers: Record<string, string> = {}) =>
  h(
    new Request('http://localhost:3000/' + file.replace(/\/route\.ts$/, '') + (file.includes('stream') ? '?max_ms=1' : ''), {
      method,
      headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', ...headers },
      body: method === 'GET' || method === 'HEAD' ? undefined : '{}',
    }),
    { params: Promise.resolve(paramsFor(file)) },
  )

async function wrapped() {
  const out: Array<{ file: string; method: string; perm: RoutePerm; scope?: Scope; h: Mod[string] }> = []
  for (const f of files) {
    const mod = await load(f)
    for (const m of Object.keys(mod).filter((k) => METHODS.includes(k))) if (mod[m]!.perm) out.push({ file: f, method: m, perm: mod[m]!.perm!, scope: mod[m]!.scope, h: mod[m]! })
  }
  return out
}

const denied = (s: number) => s === 401 || s === 403

/** Who may do what, written out independently of the code under test (SYSTEM_ARCH 9.7). */
const ROLE_CAN: Record<Role, RoutePerm[]> = {
  viewer: ['public', 'read'],
  analyst: ['public', 'read', 'edit', 'ack'],
  admin: ['public', 'read', 'edit', 'ack', 'manage'],
  owner: ['public', 'read', 'edit', 'ack', 'manage', 'owner'],
}

beforeAll(() => resetLimits())

describe('every route has an explicit permission check', () => {
  it('finds the route files', () => {
    expect(files.length).toBeGreaterThanOrEqual(30)
  })

  it('wraps every handler with route({perm}) or lists it as open with a reason, and the open list has no stale entries', async () => {
    const seenOpen = new Set<string>()
    for (const f of files) {
      const mod = await load(f)
      const handlers = Object.keys(mod).filter((k) => METHODS.includes(k))
      expect(handlers.length, `${f} exports no HTTP handler`).toBeGreaterThan(0)
      for (const m of handlers) {
        const key = `${f}:${m}`
        if (key in OPEN) {
          seenOpen.add(key)
          expect(mod[m]!.perm, `${key} is listed open but is also wrapped`).toBeUndefined()
        } else {
          expect(PERMS, `${key} has no declared permission: wrap it in route(handler, { perm }) or list it in OPEN with a reason`).toContain(mod[m]!.perm)
        }
      }
    }
    expect([...seenOpen].sort()).toEqual(Object.keys(OPEN).sort())
  })

  it('answers 401 without credentials and with a bad key on every non-public route, and never 401/403 on a public one', async () => {
    resetLimits()
    for (const r of await wrapped()) {
      resetLimits()
      const anon = (await call(r.h, r.file, r.method)).status
      const bad = (await call(r.h, r.file, r.method, { authorization: 'Bearer snk_00000000_nope-nope-nope-nope-nope-nope' })).status
      if (r.perm === 'public') {
        expect(denied(anon), `${r.file}:${r.method} anonymous`).toBe(false)
      } else {
        expect(anon, `${r.file}:${r.method} anonymous`).toBe(401)
        expect(bad, `${r.file}:${r.method} bad key`).toBe(401)
      }
    }
  })

  it('lets a key through only to read/edit routes that declare its scope, and refuses everything else with 403', async () => {
    const u = await mkUser()
    const keys: Record<string, string> = {}
    for (const s of SCOPES) keys[s] = await mkKey(u, [s])
    for (const r of await wrapped()) {
      if (r.perm === 'public') continue
      for (const [scope, k] of Object.entries(keys)) {
        resetLimits()
        const allowed = (r.perm === 'read' || r.perm === 'edit') && r.scope === scope
        const status = (await call(r.h, r.file, r.method, { authorization: `Bearer ${k}` })).status
        const label = `${r.file}:${r.method} (${r.perm}, scope ${r.scope ?? 'none'}) with a ${scope} key`
        if (allowed) expect(denied(status), label).toBe(false)
        else expect(status, label).toBe(403)
      }
    }
  })

  it('enforces the declared permission against browser sessions by workspace role', async () => {
    const owner = await mkUser()
    const cookies: Record<Role, string> = { owner: await sessionCookie(owner.user.id, owner.ws.id), admin: '', analyst: '', viewer: '' }
    for (const role of ['admin', 'analyst', 'viewer'] as const) cookies[role] = await sessionCookie((await addMember(owner.owner, role)).user.id, owner.ws.id)
    for (const r of await wrapped()) {
      for (const role of ['owner', 'admin', 'analyst', 'viewer'] as const) {
        resetLimits()
        const status = (await call(r.h, r.file, r.method, { cookie: cookies[role] })).status
        const label = `${r.file}:${r.method} (${r.perm}) as ${role}`
        if (ROLE_CAN[role].includes(r.perm)) expect(denied(status), label).toBe(false)
        else expect(status, label).toBe(403)
      }
    }
  })

  it('refuses a cross-site write made with a session cookie', async () => {
    const u = await mkUser()
    const cookie = await sessionCookie(u.user.id, u.ws.id)
    const r = (await wrapped()).find((x) => x.file === 'v1/portfolios/route.ts' && x.method === 'POST')!
    expect((await call(r.h, r.file, r.method, { cookie, origin: 'https://evil.example' })).status).toBe(403)
    expect((await call(r.h, r.file, r.method, { cookie, origin: '' })).status).toBe(403)
    expect((await call(r.h, r.file, r.method, { cookie })).status).not.toBe(403)
  })

  it('keeps the internal worker closed to anything but its token', async () => {
    const mod = await load('api/internal/worker/route.ts')
    expect((await call(mod.POST!, 'api/internal/worker/route.ts', 'POST')).status).toBe(401)
    expect((await call(mod.POST!, 'api/internal/worker/route.ts', 'POST', { authorization: 'Bearer wrong-token-wrong-token-wrong-token-1' })).status).toBe(401)
    expect((await call(mod.POST!, 'api/internal/worker/route.ts', 'POST', { authorization: `Bearer ${process.env.INTERNAL_JOB_TOKEN}` })).status).toBe(200)
  })
})
