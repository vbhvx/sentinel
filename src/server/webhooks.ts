import { createHmac, randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
import { z } from 'zod'
import { audit } from './audit'
import { decrypt, encrypt, randomToken } from './crypto'
import { one, query } from './db'
import { env } from './env'
import { AppError } from './errors'
import { WEBHOOK_EVENTS } from './events'
import { isId, newId } from './ids'
import { assertCan } from './principal'
import type { Principal } from './principal'

export interface WebhookRow { id: string; workspace_id: string; url: string; events: string[]; enabled: boolean; created_at: Date }

/** Retry schedule after the first failed attempt (SYSTEM_ARCH 7.13): 1 minute, 5 minutes, 30 minutes, 2 hours, 12 hours, then the delivery is dead. */
export const RETRY_SCHEDULE_MS = [60_000, 300_000, 1_800_000, 7_200_000, 43_200_000]

// ------------------------------------------------------------------------------------------------------ SSRF guard

const PRIVATE_V4: Array<[number, number]> = [[0x0a000000, 8], [0x7f000000, 8], [0xac100000, 12], [0xc0a80000, 16], [0xa9fe0000, 16], [0x00000000, 8], [0x64400000, 10], [0xc0000000, 24], [0xc6120000, 15], [0xe0000000, 4], [0xf0000000, 4]]
const v4 = (s: string): number => s.split('.').reduce((a, o) => a * 256 + Number(o), 0)

/**
 * A webhook URL must be https, carry no credentials, use no private, loopback, link-local or internal host, and not be a bare IP in those
 * ranges. Set WEBHOOK_ALLOW_PRIVATE=1 only for local development. Redirects are never followed and the timeout is 5 s (SYSTEM_ARCH 10.11). The check is on the literal host: no DNS is done here.
 */
export function assertSafeWebhookUrl(raw: string): URL {
  let u: URL
  try { u = new URL(raw) } catch { throw new AppError('BAD_REQUEST', 'That is not a valid URL.') }
  if (u.protocol !== 'https:') throw new AppError('BAD_REQUEST', 'Webhook URLs must use https.')
  if (u.username || u.password) throw new AppError('BAD_REQUEST', 'Put no credentials in the URL. Verify the signature instead.')
  if (raw.length > 500) throw new AppError('BAD_REQUEST', 'The URL is too long.')
  if (env().WEBHOOK_ALLOW_PRIVATE === '1') return u // local development only; off by default
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localdomain') || !host.includes('.') && isIP(host) === 0) throw new AppError('BAD_REQUEST', 'That host is not reachable from the public internet.')
  const kind = isIP(host)
  if (kind === 4) {
    const n = v4(host)
    for (const [base, bits] of PRIVATE_V4) if (n >>> (32 - bits) === base >>> (32 - bits)) throw new AppError('BAD_REQUEST', 'Private, loopback and link-local addresses are not allowed.')
  } else if (kind === 6) {
    const h = host
    if (h === '::1' || h === '::' || h.startsWith('fe80') || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('::ffff:')) throw new AppError('BAD_REQUEST', 'Private, loopback and link-local addresses are not allowed.')
  }
  return u
}

// -------------------------------------------------------------------------------------------------------- transport

export interface WebhookRequest { url: string; headers: Record<string, string>; body: string; timeoutMs: number }
export interface WebhookResponse { status: number; error?: string }
export interface WebhookTransport { send(r: WebhookRequest): Promise<WebhookResponse> }

/**
 * The only transport in this build: it makes no network call. Every delivery is recorded and answered locally so the full path (signing,
 * retries, dead letters) can be exercised. Hosts containing "fail" answer 500 and hosts containing "timeout" time out, to show the retry path.
 */
export const simulatedTransport: WebhookTransport = {
  async send(r) {
    const host = new URL(r.url).hostname
    if (host.includes('timeout')) return { status: 0, error: 'timed out after 5 s (simulated)' }
    if (host.includes('fail')) return { status: 500, error: 'HTTP 500 (simulated)' }
    return { status: 200 }
  },
}
const transport: WebhookTransport = simulatedTransport

export const sign = (secret: string, timestamp: number, body: string): string => createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')

// ------------------------------------------------------------------------------------------------------------ CRUD

const createSchema = z.object({
  url: z.string().min(8).max(500),
  events: z.array(z.enum(WEBHOOK_EVENTS)).min(1, 'Choose at least one event.').max(WEBHOOK_EVENTS.length),
}).strict()

export async function createWebhook(p: Principal, input: unknown, idempotencyKey?: string): Promise<{ webhook: WebhookRow; secret: string | null }> {
  assertCan(p, 'manage')
  if (p.type !== 'user' || !p.user) throw new AppError('FORBIDDEN', 'Webhooks are managed from a signed-in session.')
  if (!p.user.email_verified_at) throw new AppError('EMAIL_UNVERIFIED', 'Verify your email before creating webhooks.')
  const parsed = createSchema.safeParse(input)
  if (!parsed.success) throw new AppError('BAD_REQUEST', parsed.error.issues[0]!.message)
  const u = assertSafeWebhookUrl(parsed.data.url)
  if (idempotencyKey) {
    const prior = await one<WebhookRow>('SELECT id, workspace_id, url, events, enabled, created_at FROM webhooks WHERE workspace_id = $1 AND idempotency_key = $2', [p.workspaceId, idempotencyKey])
    if (prior) return { webhook: prior, secret: null }
  }
  const n = (await one<{ n: number }>('SELECT count(*)::int AS n FROM webhooks WHERE workspace_id = $1', [p.workspaceId]))!.n
  if (n >= 10) throw new AppError('QUOTA_EXCEEDED', 'A workspace holds at most 10 webhooks.')
  const secret = `whsec_${randomToken(24)}`
  const row = (await one<WebhookRow>(
    'INSERT INTO webhooks(id, workspace_id, url, secret_enc, events, created_by, idempotency_key) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, workspace_id, url, events, enabled, created_at',
    [newId('wh'), p.workspaceId, u.toString(), encrypt(secret), parsed.data.events, p.id, idempotencyKey ?? null],
  ))!
  await audit({ workspaceId: p.workspaceId, actorType: 'user', actorId: p.id, actorLabel: p.label, action: 'webhook.create', target: row.id, metadata: { url: row.url, events: row.events } })
  return { webhook: row, secret }
}

export const listWebhooks = (p: Principal) =>
  query<WebhookRow & { pending: number; dead: number; delivered: number }>(
    `SELECT w.id, w.workspace_id, w.url, w.events, w.enabled, w.created_at,
            (SELECT count(*)::int FROM webhook_deliveries d WHERE d.webhook_id = w.id AND d.status = 'pending') AS pending,
            (SELECT count(*)::int FROM webhook_deliveries d WHERE d.webhook_id = w.id AND d.status = 'dead') AS dead,
            (SELECT count(*)::int FROM webhook_deliveries d WHERE d.webhook_id = w.id AND d.status = 'delivered') AS delivered
       FROM webhooks w WHERE w.workspace_id = $1 ORDER BY w.created_at`,
    [p.workspaceId],
  )

async function mine(p: Principal, id: string): Promise<WebhookRow> {
  if (!isId('wh', id)) throw new AppError('NOT_FOUND', 'Webhook not found.')
  const w = await one<WebhookRow>('SELECT id, workspace_id, url, events, enabled, created_at FROM webhooks WHERE id = $1 AND workspace_id = $2', [id, p.workspaceId])
  if (!w) throw new AppError('NOT_FOUND', 'Webhook not found.')
  return w
}

export async function setWebhookEnabled(p: Principal, id: string, enabled: boolean): Promise<void> {
  assertCan(p, 'manage')
  await mine(p, id)
  await query('UPDATE webhooks SET enabled = $2 WHERE id = $1', [id, enabled])
  await audit({ workspaceId: p.workspaceId, actorType: p.type, actorId: p.id, actorLabel: p.label, action: enabled ? 'webhook.enable' : 'webhook.disable', target: id })
}

export async function deleteWebhook(p: Principal, id: string): Promise<void> {
  assertCan(p, 'manage')
  const w = await mine(p, id)
  await query('DELETE FROM webhooks WHERE id = $1', [id])
  await audit({ workspaceId: p.workspaceId, actorType: p.type, actorId: p.id, actorLabel: p.label, action: 'webhook.delete', target: id, metadata: { url: w.url } })
}

/** Queue a signed test event so the receiver (or the simulation) can be checked without waiting for a real breach. */
export async function sendTestEvent(p: Principal, id: string): Promise<void> {
  assertCan(p, 'manage')
  await mine(p, id)
  const eventId = randomUUID()
  await query(
    `INSERT INTO webhook_deliveries(webhook_id, event_id, event_type, payload, next_attempt_at) VALUES ($1,$2,'webhook.test',$3::jsonb, now() - interval '1 second')`,
    [id, eventId, JSON.stringify({ id: eventId, type: 'webhook.test', created_at: new Date().toISOString(), data: { message: 'A test event from Sentinel. Simulation; not advice.' } })],
  )
  await deliverDue()
}

// --------------------------------------------------------------------------------------------------------- delivery

/** Attempt every due delivery once. At-least-once: receivers dedupe on the event id, which is stable across retries. */
export async function deliverDue(max = 100, now = new Date()): Promise<{ delivered: number; failed: number; dead: number }> {
  const out = { delivered: 0, failed: 0, dead: 0 }
  const due = await query<{ id: number; webhook_id: string; event_id: string; event_type: string; payload: unknown; attempts: number; url: string; secret_enc: string; enabled: boolean; owner_status: string }>(
    `SELECT d.id, d.webhook_id, d.event_id, d.event_type, d.payload, d.attempts, w.url, w.secret_enc, w.enabled, u.status AS owner_status
       FROM webhook_deliveries d JOIN webhooks w ON w.id = d.webhook_id JOIN workspaces s ON s.id = w.workspace_id JOIN users u ON u.id = s.owner_id
      WHERE d.status = 'pending' AND d.next_attempt_at <= $1 ORDER BY d.id LIMIT $2`,
    [now, max],
  )
  for (const d of due) {
    if (!d.enabled || d.owner_status !== 'active') continue // paused: left pending until the webhook or account is active again
    const body = JSON.stringify(d.payload)
    const ts = Math.floor(now.getTime() / 1000)
    let res: WebhookResponse
    try {
      assertSafeWebhookUrl(d.url)
      res = await transport.send({
        url: d.url, body, timeoutMs: 5000,
        headers: { 'content-type': 'application/json', 'sentinel-event-id': d.event_id, 'sentinel-event-type': d.event_type, 'sentinel-signature': `t=${ts},v1=${sign(decrypt(d.secret_enc), ts, body)}`, 'user-agent': 'Sentinel-Webhooks/1' },
      })
    } catch (e) {
      res = { status: 0, error: (e as Error).message }
    }
    const attempts = d.attempts + 1
    if (res.status >= 200 && res.status < 300) {
      await query(`UPDATE webhook_deliveries SET status = 'delivered', attempts = $2, last_status = $3, last_error = NULL, delivered_at = $4 WHERE id = $1`, [d.id, attempts, res.status, now])
      out.delivered++
    } else if (attempts > RETRY_SCHEDULE_MS.length) {
      await query(`UPDATE webhook_deliveries SET status = 'dead', attempts = $2, last_status = $3, last_error = $4 WHERE id = $1`, [d.id, attempts, res.status || null, res.error ?? `HTTP ${res.status}`])
      out.dead++
    } else {
      await query(`UPDATE webhook_deliveries SET attempts = $2, last_status = $3, last_error = $4, next_attempt_at = $5 WHERE id = $1`, [d.id, attempts, res.status || null, res.error ?? `HTTP ${res.status}`, new Date(now.getTime() + RETRY_SCHEDULE_MS[attempts - 1]!)])
      out.failed++
    }
  }
  return out
}
