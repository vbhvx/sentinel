import { z } from 'zod'
import { audit } from './audit'
import { one, query, tx } from './db'
import type { Tx } from './db'
import { AppError } from './errors'
import { emit } from './events'
import { isId, newId } from './ids'
import { loadPortfolio } from './portfolios'
import { assertCan, assertScope, can } from './principal'
import type { Principal } from './principal'
import { drainJobs, enqueueCompute } from './queue'
import { metricsAt, toMetricSet } from './reads'
import { METRICS, METRIC_DEFS, OPERATORS, SEVERITIES, SCOPE_DIMS, evaluateMetric, headroom, isMetric, limitStatus } from '@/risk/limits'
import type { LimitSpec, LimitStatus, Metric, Operator, Severity } from '@/risk/limits'
import { PLANS } from '@/lib/plans'
import type { PlanId } from '@/lib/plans'

export interface LimitRow {
  id: string
  portfolio_id: string
  workspace_id: string
  name: string
  metric: Metric
  scope: LimitSpec['scope']
  operator: Operator
  threshold: string
  severity: Severity
  cooldown_minutes: number
  enabled: boolean
  locked: boolean
  version: number
  last_notified_at: Date | null
  created_at: Date
}

const scopeSchema = z.union([
  z.object({ dim: z.literal('portfolio') }).strict(),
  z.object({ dim: z.enum(SCOPE_DIMS as [string, ...string[]]), bucket: z.string().trim().min(1).max(60) }).strict(),
])

const base = z.object({
  metric: z.string(),
  scope: scopeSchema.default({ dim: 'portfolio' }),
  operator: z.enum(OPERATORS),
  threshold: z.number().finite(),
  severity: z.enum(SEVERITIES).default('WARN'),
  cooldown_minutes: z.number().int().min(0).max(10080).default(60),
  name: z.string().trim().max(80).optional(),
  enabled: z.boolean().default(true),
  locked: z.boolean().default(false),
}).strict()

export type LimitInput = z.input<typeof base>

function validate(input: unknown, partial: boolean) {
  const parsed = (partial ? base.partial() : base).safeParse(input)
  if (!parsed.success) throw new AppError('BAD_REQUEST', parsed.error.issues[0] ? `${parsed.error.issues[0].path.join('.') || 'limit'}: ${parsed.error.issues[0].message}` : 'Invalid limit.')
  const d = parsed.data
  if (d.metric !== undefined && !isMetric(d.metric)) throw new AppError('UNKNOWN_METRIC', `Unknown metric "${d.metric}". Known: ${METRICS.join(', ')}.`)
  return d as Omit<typeof d, 'metric'> & { metric?: Metric }
}

function checkScope(metric: Metric, scope: LimitSpec['scope']): void {
  const scoped = !!METRIC_DEFS[metric].scoped
  if (scoped && scope.dim === 'portfolio') throw new AppError('BAD_REQUEST', 'A bucket weight limit needs a dimension (sector, asset class, region or currency) and a bucket, or * for the largest one.')
  if (!scoped && scope.dim !== 'portfolio') throw new AppError('BAD_REQUEST', `${METRIC_DEFS[metric].label} applies to the whole portfolio and takes no bucket.`)
}

const upper = (op: Operator) => op === '<' || op === '<='
const sameScope = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Two limits on the same metric and scope conflict when they repeat each other or when no value could satisfy both. */
async function assertNoConflict(portfolioId: string, spec: LimitSpec, exceptId?: string): Promise<void> {
  const others = await query<LimitRow>('SELECT * FROM limits WHERE portfolio_id = $1 AND metric = $2 AND enabled AND ($3::text IS NULL OR id <> $3)', [portfolioId, spec.metric, exceptId ?? null])
  for (const o of others) {
    if (!sameScope(o.scope, spec.scope)) continue
    const t = Number(o.threshold)
    if (o.operator === spec.operator && t === spec.threshold) throw new AppError('LIMIT_CONFLICT', 'An identical limit already exists on this portfolio.', { conflicts_with: o.id })
    if (upper(o.operator) !== upper(spec.operator)) {
      const upperLimit = upper(o.operator) ? t : spec.threshold
      const lowerLimit = upper(o.operator) ? spec.threshold : t
      if (lowerLimit > upperLimit) throw new AppError('LIMIT_CONFLICT', 'No value could satisfy this limit together with an existing one on the same metric.', { conflicts_with: o.id })
    }
  }
}

export const listLimits = async (p: Principal, portfolioId: string): Promise<LimitRow[]> => {
  if (p.type === 'api_key') assertScope(p, 'risk:read')
  await loadPortfolio(p, portfolioId)
  return query<LimitRow>('SELECT * FROM limits WHERE portfolio_id = $1 ORDER BY created_at, id', [portfolioId])
}

export async function createLimit(p: Principal, portfolioId: string, input: LimitInput): Promise<LimitRow> {
  assertCan(p, 'edit')
  const pf = await loadPortfolio(p, portfolioId, 'edit')
  const d = validate(input, false)
  const metric = d.metric as Metric
  checkScope(metric, d.scope as unknown as LimitSpec['scope'])
  if (d.locked && !can(p, 'manage')) throw new AppError('FORBIDDEN', 'Only admins lock limits.')
  const spec: LimitSpec = { metric, scope: d.scope as unknown as LimitSpec['scope'], operator: d.operator!, threshold: d.threshold! }
  await assertNoConflict(portfolioId, spec)
  const ws = await one<{ plan: PlanId }>('SELECT plan FROM workspaces WHERE id = $1', [p.workspaceId])
  const row = await tx(async (t) => {
    await t.rows('SELECT id FROM workspaces WHERE id = $1 FOR UPDATE', [p.workspaceId])
    const n = (await t.one<{ n: number }>('SELECT count(*)::int AS n FROM limits WHERE workspace_id = $1', [p.workspaceId]))!.n
    if (n >= PLANS[ws!.plan].limits) throw new AppError('QUOTA_EXCEEDED', `The ${PLANS[ws!.plan].name} plan allows ${PLANS[ws!.plan].limits} limits. Remove one or upgrade.`)
    return (await t.one<LimitRow>(
      `INSERT INTO limits(id, portfolio_id, workspace_id, name, metric, scope, operator, threshold, severity, cooldown_minutes, enabled, locked, created_by) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [newId('lim'), pf.id, p.workspaceId, d.name || METRIC_DEFS[metric].label, metric, JSON.stringify(d.scope), d.operator, d.threshold, d.severity, d.cooldown_minutes, d.enabled, d.locked, p.type === 'user' ? p.id : null],
    ))!
  })
  await audit({ workspaceId: p.workspaceId, actorType: p.type, actorId: p.id, actorLabel: p.label, action: 'limit.create', target: row.id, metadata: { portfolio: pf.id, metric, scope: d.scope, operator: d.operator, threshold: d.threshold, severity: d.severity } })
  if (p.type === 'user') await query(`INSERT INTO checklist_items(user_id, item) VALUES ($1,'limit') ON CONFLICT DO NOTHING`, [p.id])
  await recompute(pf.id)
  return row
}

/** Optimistic concurrency: pass the version you read; a stale version is a 409. Locked limits are for admins only. */
export async function updateLimit(p: Principal, limitId: string, patch: Partial<LimitInput>, expectedVersion?: number): Promise<LimitRow> {
  assertCan(p, 'edit')
  const cur = await loadLimit(p, limitId)
  await loadPortfolio(p, cur.portfolio_id, 'edit')
  if (cur.locked && !can(p, 'manage')) throw new AppError('FORBIDDEN', 'This limit is locked. Only admins edit it.')
  if (expectedVersion !== undefined && expectedVersion !== cur.version) throw new AppError('CONFLICT', 'The limit changed since you opened it. Reload and try again.', { current_version: cur.version })
  const d = validate(patch, true)
  if (d.locked !== undefined && d.locked !== cur.locked && !can(p, 'manage')) throw new AppError('FORBIDDEN', 'Only admins lock or unlock limits.')
  const metric = (d.metric ?? cur.metric) as Metric
  const scope = (d.scope ?? cur.scope) as unknown as LimitSpec['scope']
  checkScope(metric, scope)
  const spec: LimitSpec = { metric, scope, operator: d.operator ?? cur.operator, threshold: d.threshold ?? Number(cur.threshold) }
  if (d.enabled !== false) await assertNoConflict(cur.portfolio_id, spec, cur.id)
  const row = await tx(async (t) => {
    const r = await t.one<LimitRow>(
      `UPDATE limits SET name = COALESCE($3, name), metric = $4, scope = $5::jsonb, operator = $6, threshold = $7, severity = COALESCE($8, severity), cooldown_minutes = COALESCE($9, cooldown_minutes),
              enabled = COALESCE($10, enabled), locked = COALESCE($11, locked), version = version + 1 WHERE id = $1 AND version = $2 RETURNING *`,
      [limitId, cur.version, d.name ?? null, metric, JSON.stringify(scope), spec.operator, spec.threshold, d.severity ?? null, d.cooldown_minutes ?? null, d.enabled ?? null, d.locked ?? null],
    )
    if (!r) throw new AppError('CONFLICT', 'The limit changed while you were saving. Reload and try again.')
    if (!r.enabled) await resolveLiveOf(t, p.workspaceId, r.id, 'the limit was disabled')
    return r
  })
  await audit({ workspaceId: p.workspaceId, actorType: p.type, actorId: p.id, actorLabel: p.label, action: 'limit.update', target: limitId, metadata: { old: { metric: cur.metric, scope: cur.scope, operator: cur.operator, threshold: Number(cur.threshold), severity: cur.severity, enabled: cur.enabled, locked: cur.locked }, new: { metric, scope, operator: row.operator, threshold: Number(row.threshold), severity: row.severity, enabled: row.enabled, locked: row.locked } } })
  await recompute(cur.portfolio_id)
  return row
}

export async function deleteLimit(p: Principal, limitId: string): Promise<void> {
  assertCan(p, 'edit')
  const cur = await loadLimit(p, limitId)
  await loadPortfolio(p, cur.portfolio_id, 'edit')
  if (cur.locked && !can(p, 'manage')) throw new AppError('FORBIDDEN', 'This limit is locked. Only admins delete it.')
  await tx(async (t) => {
    await resolveLiveOf(t, p.workspaceId, limitId, 'the limit was deleted')
    await t.rows('DELETE FROM limits WHERE id = $1', [limitId])
  })
  await audit({ workspaceId: p.workspaceId, actorType: p.type, actorId: p.id, actorLabel: p.label, action: 'limit.delete', target: limitId, metadata: { metric: cur.metric, scope: cur.scope, operator: cur.operator, threshold: Number(cur.threshold) } })
}

async function loadLimit(p: Principal, id: string): Promise<LimitRow> {
  if (!isId('lim', id)) throw new AppError('NOT_FOUND', 'Limit not found.')
  const l = await one<LimitRow>('SELECT * FROM limits WHERE id = $1 AND workspace_id = $2', [id, p.workspaceId])
  if (!l) throw new AppError('NOT_FOUND', 'Limit not found.')
  return l
}

/** A disabled or deleted limit cannot keep an alert open. */
async function resolveLiveOf(t: Tx, workspaceId: string, limitId: string, why: string): Promise<void> {
  const rows = await t.rows<{ id: string; portfolio_id: string }>(
    `UPDATE alerts SET status = 'RESOLVED', resolved_at = now(), resolved_by = 'system' WHERE limit_id = $1 AND status IN ('OPEN','ACKNOWLEDGED') RETURNING id, portfolio_id`, [limitId],
  )
  for (const r of rows) {
    await t.rows(`INSERT INTO alert_events(alert_id, type, payload) VALUES ($1,'resolved',$2::jsonb)`, [r.id, JSON.stringify({ reason: why })])
    await emit(t, workspaceId, 'alert.resolved', { alert_id: r.id, portfolio_id: r.portfolio_id, reason: why, status: 'RESOLVED' })
  }
}

/** Evaluation must see the new rules: recompute the newest snapshot (deterministic and idempotent), then drain the queue. */
export async function recompute(portfolioId: string): Promise<void> {
  const s = await one<{ id: string; portfolio_id: string; version: number; as_of: string }>(`SELECT id, portfolio_id, version, as_of FROM snapshots WHERE portfolio_id = $1 AND status IN ('ready','stale') ORDER BY as_of DESC LIMIT 1`, [portfolioId])
  if (!s) return
  await tx((t) => enqueueCompute(t, s, 'recompute_stale'))
  await drainJobs({ portfolioId })
}

export interface LimitReading extends LimitRow {
  value: number | null
  headroom: number | null
  status: LimitStatus
  scopeLabel: string
  alertId: string | null
  alertStatus: string | null
}

/** Every limit of a portfolio with its current value, headroom and status, read from the newest computed metrics. */
export async function limitReadings(p: Principal, portfolioId: string): Promise<LimitReading[]> {
  const limits = await listLimits(p, portfolioId)
  const m = await metricsAt(portfolioId)
  const set = m ? toMetricSet(m) : null
  const live = await query<{ id: string; limit_id: string; status: string }>(`SELECT id, limit_id, status FROM alerts WHERE portfolio_id = $1 AND limit_id IS NOT NULL AND status IN ('OPEN','ACKNOWLEDGED')`, [portfolioId])
  return limits.map((l) => {
    const spec: LimitSpec = { metric: l.metric, scope: l.scope, operator: l.operator, threshold: Number(l.threshold) }
    const ev = set ? evaluateMetric(spec, set) : null
    const a = live.find((x) => x.limit_id === l.id)
    const v = ev?.value ?? null
    return { ...l, value: v, headroom: v === null ? null : headroom(spec.operator, v, spec.threshold), status: l.enabled ? limitStatus(spec.operator, v, spec.threshold) : 'na', scopeLabel: ev?.scopeLabel ?? 'portfolio', alertId: a?.id ?? null, alertStatus: a?.status ?? null }
  })
}

export const LIMIT_TEMPLATES = {
  none: { label: 'None. I will add my own.', limits: [] as LimitInput[] },
  balanced: {
    label: 'Balanced: position at most 15%, top 5 at most 60%, any sector at most 40%, max drawdown at most 20%, price coverage at least 90%',
    limits: [
      { metric: 'max_position_weight', operator: '<=', threshold: 0.15, severity: 'WARN' },
      { metric: 'top5', operator: '<=', threshold: 0.6, severity: 'WARN' },
      { metric: 'bucket_weight', scope: { dim: 'sector', bucket: '*' }, operator: '<=', threshold: 0.4, severity: 'WARN' },
      { metric: 'max_drawdown', operator: '<=', threshold: 0.2, severity: 'CRITICAL' },
      { metric: 'coverage_pct', operator: '>=', threshold: 90, severity: 'INFO' },
    ] as LimitInput[],
  },
  conservative: {
    label: 'Conservative: position at most 10%, leverage at most 1.0x, effective positions at least 8, max drawdown at most 12%',
    limits: [
      { metric: 'max_position_weight', operator: '<=', threshold: 0.1, severity: 'WARN' },
      { metric: 'leverage', operator: '<=', threshold: 1, severity: 'WARN' },
      { metric: 'effective_n', operator: '>=', threshold: 8, severity: 'WARN' },
      { metric: 'max_drawdown', operator: '<=', threshold: 0.12, severity: 'CRITICAL' },
    ] as LimitInput[],
  },
} as const
export type LimitTemplate = keyof typeof LIMIT_TEMPLATES

export async function applyTemplate(p: Principal, portfolioId: string, tpl: string): Promise<number> {
  if (!(tpl in LIMIT_TEMPLATES)) throw new AppError('BAD_REQUEST', 'Unknown template.')
  let n = 0
  for (const l of LIMIT_TEMPLATES[tpl as LimitTemplate].limits) { await createLimit(p, portfolioId, l); n++ }
  return n
}
