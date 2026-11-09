import { timingSafeEqual } from 'node:crypto'
import { env } from '@/server/env'
import { runScheduled } from '@/server/scheduled'

export const dynamic = 'force-dynamic'

/**
 * POST /api/internal/worker: one tick of every background job (queue, outbox, stale sweeps, webhook retries, retention, account lifecycle). Not part of
 * the public API: it checks its own bearer token (INTERNAL_JOB_TOKEN) in constant time and is closed (404) while no token is configured.
 */
export async function POST(req: Request): Promise<Response> {
  const token = env().INTERNAL_JOB_TOKEN
  if (!token) return new Response('Not found', { status: 404 })
  const given = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') ?? '')?.[1] ?? ''
  const a = Buffer.from(given)
  const b = Buffer.from(token)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return Response.json({ title: 'UNAUTHENTICATED', status: 401 }, { status: 401 })
  return Response.json(await runScheduled())
}
