import { z } from 'zod'
import { listAlerts, getAlert, acknowledgeAlert, resolveAlert } from './alerts'
import { one } from './db'
import { whatIfPortfolio } from './analysis'
import { readJson } from './api'
import type { ApiCtx } from './api'
import { createApiKey, listApiKeys, revokeApiKey } from './apikeys'
import { deleteClassification, listClassifications, upsertClassification } from './classifications'
import { AppError } from './errors'
import { createLimit, deleteLimit, limitReadings, updateLimit } from './limits'
import { createPortfolio, listPortfolios, loadPortfolio } from './portfolios'
import { assertCan, assertScope } from './principal'
import { metricsAt, navSeries, listSnapshots, newestSnapshot, series, toMetricSet } from './reads'
import { importCsv, parseDate, putSnapshot } from './snapshots'
import { createWebhook, deleteWebhook, listWebhooks, sendTestEvent, setWebhookEnabled } from './webhooks'
import { alertJson, limitJson, metricsJson, portfolioJson, snapshotJson } from './serialize'
import { DIMS } from '@/risk/types'
import type { Dim } from '@/risk/types'
import { drawdownStats, buildChain } from '@/risk/drawdown'
import { round } from '@/risk/metrics'
import { SCOPES } from '@/lib/plans'
import { confirmPassword } from './identity'

type P = { id: string }
const env = (status: number, body: unknown) => ({ status, body })
const MAX_SNAPSHOT_BYTES = 8 * 1024 * 1024

async function body(c: ApiCtx<any>, max = 256 * 1024) {
  return readJson(c.req, max)
}

const q = (c: ApiCtx<any>, k: string) => c.url.searchParams.get(k) ?? undefined
const dateQ = (c: ApiCtx<any>, k: string) => { const v = q(c, k); return v ? parseDate(v) : undefined }

async function latestOr409(portfolioId: string, asOf?: string) {
  const m = await metricsAt(portfolioId, asOf)
  if (!m) throw new AppError('NO_SNAPSHOT', 'This portfolio has no computed snapshot yet. PUT one first.')
  return m
}

export const v1 = {
  portfolios: async (c: ApiCtx) => ({ data: (await listPortfolios(c.p)).map(portfolioJson) }),
  portfolioCreate: async (c: ApiCtx) => {
    assertScope(c.p, 'snapshot:write')
    return env(201, portfolioJson(await createPortfolio(c.p, (await body(c)) as never)))
  },
  portfolioGet: async (c: ApiCtx<P>) => {
    const pf = await loadPortfolio(c.p, c.params.id)
    const s = await newestSnapshot(pf.id)
    return { ...portfolioJson(pf), newest_snapshot: s ? snapshotJson(s) : null }
  },

  snapshotPut: async (c: ApiCtx<P & { date: string }>) => {
    const r = await putSnapshot(c.p, c.params.id, c.params.date, await body(c, MAX_SNAPSHOT_BYTES), 'api')
    return env(r.created ? 201 : 200, { snapshot_id: r.snapshot_id, as_of: c.params.date, version: r.version, status: r.status, error: r.error, warnings: r.warnings })
  },
  snapshotsCsv: async (c: ApiCtx<P>) => {
    const ct = c.req.headers.get('content-type') ?? ''
    if (!/^text\/csv/i.test(ct)) throw new AppError('UNSUPPORTED_MEDIA', 'Send the file as Content-Type: text/csv.')
    const as_of = q(c, 'as_of')
    if (!as_of) throw new AppError('BAD_REQUEST', 'Add ?as_of=YYYY-MM-DD (and optionally cash= and net_flow=).')
    const len = Number(c.req.headers.get('content-length') ?? 0)
    if (len > 1_000_000) throw new AppError('PAYLOAD_TOO_LARGE', 'The file is larger than 1 MB.')
    const text = await c.req.text()
    const num = (k: string) => { const v = q(c, k); if (v === undefined) return undefined; const n = Number(v); if (!Number.isFinite(n)) throw new AppError('BAD_REQUEST', `${k} must be a number.`); return n }
    const r = await importCsv(c.p, c.params.id, as_of, text, { cash: num('cash'), net_flow: num('net_flow') })
    return env(202, { snapshot_id: r.snapshot_id, as_of, status: r.status, error: r.error, warnings: r.warnings })
  },
  snapshotsList: async (c: ApiCtx<P>) => {
    await loadPortfolio(c.p, c.params.id)
    const rows = await listSnapshots(c.params.id, dateQ(c, 'from'), dateQ(c, 'to'))
    return { data: rows.map(snapshotJson) }
  },

  riskLatest: async (c: ApiCtx<P>) => {
    await loadPortfolio(c.p, c.params.id)
    const m = await latestOr409(c.params.id)
    const stale = (await newestSnapshot(c.params.id))
    return { ...metricsJson(m, await alertsOpen(c.params.id)), stale_prices: m.detail.stale, excluded_symbols: m.detail.excluded, ...(stale && stale.as_of > m.as_of ? { warning: `Snapshot ${stale.as_of} is ${stale.status}; these numbers are from ${m.as_of}.` } : {}) }
  },
  riskExposure: async (c: ApiCtx<P>) => {
    await loadPortfolio(c.p, c.params.id)
    const by = (q(c, 'by') ?? 'sector') as Dim
    if (!DIMS.includes(by)) throw new AppError('BAD_REQUEST', `by must be one of ${DIMS.join(', ')}.`)
    const m = await latestOr409(c.params.id, dateQ(c, 'as_of'))
    const set = toMetricSet(m)
    return {
      as_of: m.as_of, by, nav: String(round(m.nav, 2)), gross: String(round(m.gross, 2)), net: String(round(m.net, 2)), leverage: round(m.leverage),
      buckets: set.dims[by].map((b) => ({ bucket: b.key, gross: String(round(b.gross, 2)), net: String(round(b.net, 2)), long: String(round(b.long, 2)), short: String(round(b.short, 2)), weight_nav: round(b.weightNav), share_of_gross: round(b.share), positions: b.count })),
    }
  },
  riskConcentration: async (c: ApiCtx<P>) => {
    await loadPortfolio(c.p, c.params.id)
    const m = await latestOr409(c.params.id, dateQ(c, 'as_of'))
    return {
      as_of: m.as_of, top1: round(m.top1), top3: round(m.top3), top5: round(m.top5), top10: round(m.top10), hhi: round(m.hhi), effective_n: round(m.effective_n), sector_hhi: round(m.sector_hhi), asset_hhi: round(m.asset_hhi),
      max_position_weight: round(m.max_position_weight), contributors: m.detail.positions.slice(0, 20).map((p) => ({ symbol: p.symbol, weight: round(p.weight), abs_weight: round(p.absWeight), hhi_share: round(m.hhi > 0 ? (p.absWeight * p.absWeight) / m.hhi : 0) })),
      model_version: m.model_version,
    }
  },
  riskDrawdown: async (c: ApiCtx<P>) => {
    await loadPortfolio(c.p, c.params.id)
    const rows = await navSeries(c.params.id, dateQ(c, 'from'), dateQ(c, 'to'))
    if (!rows.length) throw new AppError('NO_SNAPSHOT', 'This portfolio has no computed snapshot yet.')
    const chain = buildChain(rows.map((r) => ({ date: r.as_of, nav: r.nav, netFlow: r.net_flow })))
    const s = drawdownStats(chain)
    return {
      from: rows[0]!.as_of, to: rows[rows.length - 1]!.as_of, current: round(s.current), max: round(s.max), peak_date: s.peakDate, trough_date: s.troughDate, recovery_date: s.recoveryDate,
      days_since_peak: s.daysSincePeak, time_under_water_days: s.underwaterDays, window: s.window,
      note: 'Flow-adjusted: external cash flows (net_flow) are removed from returns before the index is chained. When from/to is given the chain restarts at from.',
      series: chain.map((r) => ({ as_of: r.date, nav: String(round(r.nav, 2)), index: round(r.idx), drawdown: round(r.dd) })),
    }
  },
  riskSeries: async (c: ApiCtx<P>) => {
    await loadPortfolio(c.p, c.params.id)
    const metric = q(c, 'metric')
    if (!metric) throw new AppError('UNKNOWN_METRIC', 'Pass ?metric=hhi (or another metric).')
    const res = (q(c, 'resolution') ?? 'daily') as 'raw' | 'daily' | 'weekly'
    if (!['raw', 'daily', 'weekly'].includes(res)) throw new AppError('BAD_REQUEST', 'resolution is raw, daily or weekly.')
    const pts = await series(c.params.id, metric, { from: dateQ(c, 'from'), to: dateQ(c, 'to'), resolution: res })
    return { metric, resolution: res, count: pts.length, max_points: 5000, points: pts.map((p) => [p.as_of, round(p.value)]) }
  },
  whatIf: async (c: ApiCtx<P>) => whatIfPortfolio(c.p, c.params.id, await body(c)),

  limitsList: async (c: ApiCtx<P>) => {
    assertScope(c.p, 'risk:read')
    return { data: (await limitReadings(c.p, c.params.id)).map((l) => ({ ...limitJson(l), value: l.value === null ? null : round(l.value), headroom: l.headroom === null ? null : round(l.headroom), status: l.status, open_alert_id: l.alertId })) }
  },
  limitCreate: async (c: ApiCtx<P>) => env(201, limitJson(await createLimit(c.p, c.params.id, (await body(c)) as never))),
  limitUpdate: async (c: ApiCtx<P & { limitId: string }>) => {
    const ifMatch = c.req.headers.get('if-match')?.replace(/"/g, '')
    return limitJson(await updateLimit(c.p, c.params.limitId, (await body(c)) as never, ifMatch ? Number(ifMatch) : undefined))
  },
  limitDelete: async (c: ApiCtx<P & { limitId: string }>) => { await deleteLimit(c.p, c.params.limitId); return new Response(null, { status: 204 }) },

  alertsList: async (c: ApiCtx) => {
    assertScope(c.p, 'alert:read')
    const sev = q(c, 'severity')?.toUpperCase()
    if (sev && !['INFO', 'WARN', 'CRITICAL'].includes(sev)) throw new AppError('BAD_REQUEST', 'severity is INFO, WARN or CRITICAL.')
    const r = await listAlerts(c.p, { status: q(c, 'status')?.split(','), severity: sev as never, portfolioId: q(c, 'portfolio_id'), cursor: q(c, 'cursor'), limit: q(c, 'limit') ? Number(q(c, 'limit')) : undefined })
    return { data: r.items.map(alertJson), next_cursor: r.next_cursor }
  },
  alertGet: async (c: ApiCtx<P>) => {
    const g = await getAlert(c.p, c.params.id)
    return { ...alertJson({ ...g.alert, portfolio_name: g.portfolio.name }), events: g.events.map((e) => ({ type: e.type, at: e.at, actor: e.actor, payload: e.payload })) }
  },
  alertAck: async (c: ApiCtx<P>) => {
    const b = z.object({ note: z.string().max(1000).optional() }).strict().parse(await body(c).catch(() => ({})))
    return alertJson(await acknowledgeAlert(c.p, c.params.id, b.note ?? ''))
  },
  alertResolve: async (c: ApiCtx<P>) => alertJson(await resolveAlert(c.p, c.params.id)),

  classificationsList: async (c: ApiCtx) => ({ data: await listClassifications(c.p) }),
  classificationUpsert: async (c: ApiCtx) => env(200, await upsertClassification(c.p, await body(c))),
  classificationDelete: async (c: ApiCtx<P>) => { await deleteClassification(c.p, c.params.id); return new Response(null, { status: 204 }) },

  webhooksList: async (c: ApiCtx) => { assertCan(c.p, 'manage'); return { data: await listWebhooks(c.p) } },
  webhookCreate: async (c: ApiCtx) => {
    const r = await createWebhook(c.p, await body(c), c.req.headers.get('idempotency-key') ?? undefined)
    return env(r.secret ? 201 : 200, { ...r.webhook, secret: r.secret, secret_note: r.secret ? 'Shown once. Verify Sentinel-Signature: t=<unix>,v1=HMAC_SHA256(secret, "<t>.<body>").' : 'Returned by an earlier call with the same Idempotency-Key.' })
  },
  webhookPatch: async (c: ApiCtx<P>) => { const b = z.object({ enabled: z.boolean() }).strict().parse(await body(c)); await setWebhookEnabled(c.p, c.params.id, b.enabled); return { id: c.params.id, enabled: b.enabled } },
  webhookTest: async (c: ApiCtx<P>) => { await sendTestEvent(c.p, c.params.id); return env(202, { queued: true }) },
  webhookDelete: async (c: ApiCtx<P>) => { await deleteWebhook(c.p, c.params.id); return new Response(null, { status: 204 }) },

  keysList: async (c: ApiCtx) => { assertCan(c.p, 'manage'); return { data: await listApiKeys(c.p.workspaceId) } },
  keyCreate: async (c: ApiCtx) => {
    if (c.p.type !== 'user' || !c.p.user) throw new AppError('FORBIDDEN', 'Keys are created from a signed-in session.')
    const b = z.object({ name: z.string(), scopes: z.array(z.enum(SCOPES as [string, ...string[]])), password: z.string(), expires_in_days: z.number().int().optional() }).strict().parse(await body(c))
    const k = await createApiKey(c.p.user, c.p.workspaceId, b.name, b.scopes, b.password, b.expires_in_days)
    return env(201, { key: k.key, id: k.row.id, prefix: k.row.prefix, scopes: k.row.scopes, note: 'Shown once; only a hash is stored.' })
  },
  keyRevoke: async (c: ApiCtx<P>) => {
    if (c.p.type !== 'user' || !c.p.user) throw new AppError('FORBIDDEN', 'Keys are revoked from a signed-in session.')
    const b = z.object({ password: z.string() }).strict().parse(await body(c))
    await confirmPassword(c.p.user, b.password)
    await revokeApiKey(c.p.user, c.p.workspaceId, c.params.id, b.password)
    return new Response(null, { status: 204 })
  },
}

async function alertsOpen(portfolioId: string): Promise<number> {
  return (await one<{ n: number }>(`SELECT count(*)::int AS n FROM alerts WHERE portfolio_id = $1 AND status IN ('OPEN','ACKNOWLEDGED')`, [portfolioId]))?.n ?? 0
}
