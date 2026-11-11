import { route } from '@/server/api'
import { one, query } from '@/server/db'
import { accessOf } from '@/server/portfolios'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const TOPICS = ['alert.opened', 'alert.updated', 'alert.escalated', 'alert.acknowledged', 'alert.resolved', 'metrics.ready', 'snapshot.failed']

/**
 * Server-sent events for one workspace (SYSTEM_ARCH 12.2): alert.* and metrics.ready, a heartbeat every 25 s, and Last-Event-ID resume from the
 * outbox (events are kept; a client that is further behind than 5 minutes should refetch instead). The outbox id is the event id, so order is
 * the id order. Delivery is at-least-once. Alerts on portfolios the caller may not see are never sent.
 */
export const GET = route(async (c) => {
  const { req, p, url, requestId } = c
  const hdr = req.headers.get('last-event-id') ?? url.searchParams.get('last_event_id')
  const maxMs = Math.min(Number(url.searchParams.get('max_ms') ?? 0) || 0, 3_600_000)
  let last = hdr && /^\d+$/.test(hdr) ? Number(hdr) : (await one<{ m: number }>('SELECT COALESCE(max(id), 0) AS m FROM outbox WHERE workspace_id = $1', [p.workspaceId]))!.m
  const enc = new TextEncoder()
  const started = Date.now()
  let beat = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  const visible = new Map<string, boolean>()

  const stream = new ReadableStream<Uint8Array>({
    async start(ctrl) {
      const send = (s: string) => { try { ctrl.enqueue(enc.encode(s)) } catch {} }
      send(`retry: 3000\n: connected ${requestId}\n\n`)
      const tick = async () => {
        try {
          const rows = await query<{ id: number; topic: string; payload: Record<string, any> }>(
            `SELECT id, topic, payload FROM outbox WHERE workspace_id = $1 AND id > $2 AND topic = ANY($3) AND created_at > now() - interval '5 minutes' ORDER BY id LIMIT 200`,
            [p.workspaceId, last, TOPICS],
          )
          for (const r of rows) {
            last = r.id
            const pid = r.payload.portfolio_id as string | undefined
            if (pid && p.type === 'user') {
              if (!visible.has(pid)) {
                const pf = await one<{ id: string; restricted: boolean }>('SELECT id, restricted FROM portfolios WHERE id = $1 AND workspace_id = $2', [pid, p.workspaceId])
                visible.set(pid, !!pf && (await accessOf(p, pf)) !== 'none')
              }
              if (!visible.get(pid)) continue
            }
            send(`id: ${r.id}\nevent: ${r.topic}\ndata: ${JSON.stringify(r.payload)}\n\n`)
            beat = Date.now()
          }
          if (Date.now() - beat >= 25_000) { send(': heartbeat\n\n'); beat = Date.now() }
        } catch { /* keep the stream; the next tick retries */ }
        if (maxMs && Date.now() - started >= maxMs) { try { ctrl.close() } catch {} return }
        timer = setTimeout(tick, 1000)
      }
      req.signal.addEventListener('abort', () => { if (timer) clearTimeout(timer); try { ctrl.close() } catch {} })
      await tick()
    },
    cancel() { if (timer) clearTimeout(timer) },
  })
  return new Response(stream, { headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', connection: 'keep-alive', 'x-request-id': requestId } })
}, { perm: 'read', scope: 'alert:read' })
