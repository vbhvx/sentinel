import { z } from 'zod'
import { audit } from './audit'
import { one, query, tx } from './db'
import { AppError } from './errors'
import { dispatchOutbox } from './dispatcher'
import { emit } from './events'
import { newId } from './ids'
import { loadPortfolio } from './portfolios'
import { assertCan, assertScope } from './principal'
import type { Principal } from './principal'
import { drainJobs, enqueueCompute } from './queue'
import { parsePositionsCsv } from '@/risk/csv'
import { normalisePositions } from '@/risk/normalise'
import { DomainError } from '@/risk/types'
import { PLANS } from '@/lib/plans'
import type { PlanId } from '@/lib/plans'

const dec = z.union([z.string().regex(/^[+-]?\d{1,18}(\.\d{1,8})?$/, 'must be a decimal number'), z.number()]).transform(Number).pipe(z.number().finite('must be a finite number'))

const position = z.object({
  symbol: z.string().trim().min(1).max(16),
  quantity: dec,
  price: dec.nullish(),
  currency: z.string().trim().length(3).optional(),
  asset_class: z.string().trim().max(40).optional(),
  sector: z.string().trim().max(40).optional(),
  region: z.string().trim().max(40).optional(),
}).strict()

export const snapshotSchema = z.object({
  cash: dec.default(0),
  net_flow: dec.default(0),
  positions: z.array(position).max(25_000),
}).strict()

export type SnapshotSource = 'ui' | 'csv' | 'api' | 'sample'

export interface PutResult {
  snapshot_id: string
  created: boolean
  version: number
  status: string
  error: string | null
  warnings: { stale: string[]; excluded: string[] }
}

export const todayUtc = (): string => new Date().toISOString().slice(0, 10)

export function parseDate(s: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`)) || new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) !== s) throw new AppError('BAD_REQUEST', 'The date must be a real calendar date written YYYY-MM-DD.')
  if (s > todayUtc()) throw new AppError('BAD_REQUEST', 'A snapshot cannot be dated in the future.')
  if (s < '1990-01-01') throw new AppError('BAD_REQUEST', 'That date is too far in the past.')
  return s
}

/**
 * Accept a snapshot for one date (PUT by date: naturally idempotent, last writer wins with a version bump). Validates strictly, normalises
 * (prices, FX, stale handling), stores snapshot and holdings and enqueues the compute job in one transaction, then runs the queue for this
 * portfolio so the metrics, limits and alerts are ready when the call returns. If the compute step fails, the snapshot says why.
 */
export async function putSnapshot(p: Principal, portfolioId: string, asOfIn: string, body: unknown, source: SnapshotSource, opts: { drain?: boolean } = {}): Promise<PutResult> {
  if (p.type === 'api_key') assertScope(p, 'snapshot:write')
  else assertCan(p, 'edit')
  const pf = await loadPortfolio(p, portfolioId, 'edit')
  const asOf = parseDate(asOfIn)
  const parsed = snapshotSchema.safeParse(body)
  if (!parsed.success) {
    const i = parsed.error.issues[0]!
    throw new AppError('UNPROCESSABLE', `${i.path.join('.') || 'body'}: ${i.message}`, { issues: parsed.error.issues.slice(0, 10).map((x) => ({ path: x.path.join('.'), message: x.message })) })
  }
  const d = parsed.data
  if (d.cash < 0 && pf.cash_policy !== 'allow_negative') throw new AppError('UNPROCESSABLE', 'Cash is negative, and this portfolio does not allow it. Change the cash policy in its settings if you simulate margin.')

  const ws = (await one<{ plan: PlanId }>('SELECT plan FROM workspaces WHERE id = $1', [p.workspaceId]))!
  const plan = PLANS[ws.plan]
  const others = (await one<{ n: number }>(
    `SELECT count(*)::int AS n FROM holdings h WHERE h.snapshot_id IN (SELECT DISTINCT ON (s.portfolio_id) s.id FROM snapshots s JOIN portfolios q ON q.id = s.portfolio_id
       WHERE q.workspace_id = $1 AND q.archived_at IS NULL AND q.id <> $2 ORDER BY s.portfolio_id, s.as_of DESC)`,
    [p.workspaceId, portfolioId],
  ))!.n
  if (others + d.positions.length > plan.positions) throw new AppError('QUOTA_EXCEEDED', `The ${plan.name} plan allows ${plan.positions} positions across your portfolios; this would make ${others + d.positions.length}.`)
  if (source === 'api') {
    const today = (await one<{ n: number }>(`SELECT count(*)::int AS n FROM snapshots WHERE workspace_id = $1 AND source = 'api' AND updated_at >= date_trunc('day', now())`, [p.workspaceId]))!.n
    if (today >= plan.snapshotsPerDay) throw new AppError('QUOTA_EXCEEDED', `The ${plan.name} plan accepts ${plan.snapshotsPerDay} API snapshots a day.`)
  }

  const last = new Map((await query<{ symbol: string; price: string; as_of: string }>(
    `SELECT DISTINCT ON (h.symbol) h.symbol, h.price, s.as_of FROM holdings h JOIN snapshots s ON s.id = h.snapshot_id
      WHERE s.portfolio_id = $1 AND s.as_of < $2 AND h.price IS NOT NULL ORDER BY h.symbol, s.as_of DESC`,
    [portfolioId, asOf],
  )).map((r) => [r.symbol, { price: Number(r.price), date: r.as_of }]))

  let norm
  try {
    norm = normalisePositions(d.positions.map((x) => ({ ...x, price: x.price ?? null })), {
      base: pf.base_currency, asOf, allowShort: pf.allow_short, staleLimitDays: pf.stale_limit_days, lastPrice: (s) => last.get(s) ?? null, maxPositions: plan.positions,
    })
  } catch (e) {
    if (e instanceof DomainError) throw new AppError('UNPROCESSABLE', e.message, { reason: e.code })
    throw e
  }

  const out = await tx(async (t) => {
    await t.rows('SELECT id FROM portfolios WHERE id = $1 FOR UPDATE', [portfolioId])
    const raw = { cash: d.cash, net_flow: d.net_flow, positions: d.positions.map((x) => ({ ...x, symbol: x.symbol.trim().toUpperCase() })) }
    const s = (await t.one<{ id: string; version: number; created: boolean }>(
      `INSERT INTO snapshots(id, portfolio_id, workspace_id, as_of, source, net_flow, cash, raw, status, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,'normalised',$9)
       ON CONFLICT (portfolio_id, as_of) DO UPDATE SET source = EXCLUDED.source, net_flow = EXCLUDED.net_flow, cash = EXCLUDED.cash, raw = EXCLUDED.raw, version = snapshots.version + 1,
              status = 'normalised', error = NULL, created_by = EXCLUDED.created_by, updated_at = now()
       RETURNING id, version, (xmax = 0) AS created`,
      [newId('snap'), portfolioId, p.workspaceId, asOf, source, d.net_flow, d.cash, JSON.stringify(raw), p.label],
    ))!
    await t.rows('DELETE FROM holdings WHERE snapshot_id = $1', [s.id])
    for (let i = 0; i < norm.length; i += 2000) {
      const c = norm.slice(i, i + 2000)
      await t.rows(
        `INSERT INTO holdings(snapshot_id, symbol, quantity, price, price_used, price_date, currency, fx_rate, market_value, stale, excluded)
         SELECT $1, u.symbol, u.quantity, u.price, u.price_used, u.price_date, u.currency, u.fx, u.mv, u.stale, u.excluded
           FROM unnest($2::text[], $3::numeric[], $4::numeric[], $5::numeric[], $6::date[], $7::text[], $8::numeric[], $9::numeric[], $10::bool[], $11::bool[])
                AS u(symbol, quantity, price, price_used, price_date, currency, fx, mv, stale, excluded)`,
        [s.id, c.map((x) => x.symbol), c.map((x) => x.quantity), c.map((x) => x.price), c.map((x) => x.priceUsed), c.map((x) => x.priceDate), c.map((x) => x.currency), c.map((x) => x.fx), c.map((x) => x.marketValue), c.map((x) => x.stale), c.map((x) => x.excluded)],
      )
    }
    await enqueueCompute(t, { id: s.id, portfolio_id: portfolioId, version: s.version, as_of: asOf })
    await emit(t, p.workspaceId, 'snapshot.ingested', { portfolio_id: portfolioId, snapshot_id: s.id, as_of: asOf, version: s.version, positions: norm.length })
    return s
  })
  await audit({ workspaceId: p.workspaceId, actorType: p.type, actorId: p.id, actorLabel: p.label, action: out.created ? 'snapshot.create' : 'snapshot.replace', target: out.id, metadata: { portfolio: portfolioId, as_of: asOf, positions: norm.length, source } })
  if (p.type === 'user') await query(`INSERT INTO checklist_items(user_id, item) VALUES ($1,'import') ON CONFLICT DO NOTHING`, [p.id])

  if (opts.drain !== false) {
    try {
      await drainJobs({ portfolioId })
      await dispatchOutbox()
    } catch (e) {
      console.error(JSON.stringify({ level: 'error', msg: 'inline drain failed', snapshot: out.id, error: (e as Error).message }))
    }
  }
  const after = (await one<{ status: string; error: string | null }>('SELECT status, error FROM snapshots WHERE id = $1', [out.id]))!
  return {
    snapshot_id: out.id, created: out.created, version: out.version, status: after.status === 'normalised' ? 'computing' : after.status, error: after.error,
    warnings: { stale: norm.filter((x) => x.stale && !x.excluded).map((x) => x.symbol), excluded: norm.filter((x) => x.excluded).map((x) => x.symbol) },
  }
}

export interface CsvPreview { rows: number; errors: { line: number; message: string }[]; columns: Record<string, string>; sample: { symbol: string; quantity: number; price: number | null }[] }

export function previewCsv(text: string): CsvPreview {
  const r = parsePositionsCsv(text)
  return { rows: r.rows.length, errors: r.errors, columns: r.columns, sample: r.rows.slice(0, 8).map((x) => ({ symbol: x.symbol, quantity: x.quantity, price: x.price ?? null })) }
}

/** CSV import: all rows or none. A row-level problem rejects the file and says which line, so nothing half-loaded is ever computed. */
export async function importCsv(p: Principal, portfolioId: string, asOf: string, text: string, extra: { cash?: number; net_flow?: number } = {}): Promise<PutResult> {
  if (Buffer.byteLength(text) > 1_000_000) throw new AppError('PAYLOAD_TOO_LARGE', 'The file is larger than 1 MB.')
  const r = parsePositionsCsv(text)
  if (r.errors.length) throw new AppError('UNPROCESSABLE', `Row ${r.errors[0]!.line}: ${r.errors[0]!.message}`, { errors: r.errors.slice(0, 20) })
  if (!r.rows.length) throw new AppError('UNPROCESSABLE', 'The file has no positions.')
  return putSnapshot(p, portfolioId, asOf, { cash: extra.cash ?? 0, net_flow: extra.net_flow ?? 0, positions: r.rows.map((x) => ({ ...x, price: x.price ?? undefined })) }, 'csv')
}
