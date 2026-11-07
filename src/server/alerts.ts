import { audit } from './audit'
import { one, query, tx } from './db'
import type { Tx } from './db'
import { AppError } from './errors'
import { emit } from './events'
import { isId } from './ids'
import { newId } from './ids'
import { accessOf, loadPortfolio } from './portfolios'
import type { PortfolioRow } from './portfolios'
import { assertCan, assertScope } from './principal'
import type { Principal } from './principal'
import { ESCALATE_AT, METRIC_DEFS, bump, decide, evaluateMetric, formatValue, overshoot } from '@/risk/limits'
import type { LimitSpec, Metric, Operator, Severity } from '@/risk/limits'
import { round } from '@/risk/metrics'
import type { Contributor, MetricSet } from '@/risk/types'

export type AlertStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED'

export interface AlertRow {
  id: string
  workspace_id: string
  portfolio_id: string
  limit_id: string | null
  kind: 'LIMIT' | 'DATA_QUALITY' | 'STALE_DATA'
  title: string
  metric: string
  operator: string
  status: AlertStatus
  severity: Severity
  first_breached_at: Date
  last_evaluated_at: Date
  current_value: number
  threshold: number
  limit_version: number | null
  snapshot_id: string | null
  as_of: string | null
  acknowledged_by: string | null
  acknowledged_at: Date | null
  ack_note: string | null
  resolved_at: Date | null
  resolved_by: string | null
  escalated: boolean
  contributors: Contributor[]
  scope_label: string
}

export interface EvalCtx { workspaceId: string; portfolioId: string; portfolioName: string; snapshotId: string; asOf: string; set: MetricSet; currency: string }

interface LimitRow { id: string; name: string; metric: Metric; scope: LimitSpec['scope']; operator: Operator; threshold: string; severity: Severity; cooldown_minutes: number; version: number; last_notified_at: Date | null }

const payloadOf = (a: Pick<AlertRow, 'id' | 'portfolio_id' | 'limit_id' | 'kind' | 'title' | 'metric' | 'operator' | 'severity' | 'status' | 'current_value' | 'threshold' | 'as_of' | 'scope_label'>, portfolioName: string, extra: Record<string, unknown> = {}) => ({
  alert_id: a.id, portfolio_id: a.portfolio_id, portfolio_name: portfolioName, limit_id: a.limit_id, kind: a.kind, title: a.title, metric: a.metric, operator: a.operator,
  severity: a.severity, status: a.status, value: round(a.current_value), threshold: round(a.threshold), as_of: a.as_of, scope: a.scope_label, ...extra,
})

const roundContribs = (c: Contributor[]): Contributor[] => c.map((x) => ({ key: x.key, weight: round(x.weight), ...(x.share !== undefined ? { share: round(x.share) } : {}) }))

const titleOf = (spec: LimitSpec, scopeLabel: string, ccy: string): string =>
  `${METRIC_DEFS[spec.metric].label}${scopeLabel !== 'portfolio' ? ` (${scopeLabel})` : ''} ${spec.operator} ${formatValue(spec.metric, spec.threshold, ccy)}`

/**
 * Evaluate every enabled limit of the portfolio against fresh metrics and move alerts through OPEN -> ACKNOWLEDGED -> RESOLVED (B4, ADR 005).
 * Runs inside the compute transaction. Limit rows are locked FOR SHARE, so an edit waits for the evaluation and is followed by a recompute
 * (13.2). Hysteresis (5% of the threshold) decides when an alert resolves; the limit's cooldown decides whether an opened alert notifies.
 * Returns the number of live alerts left on the portfolio.
 */
export async function evaluateAlerts(t: Tx, c: EvalCtx): Promise<number> {
  const limits = await t.rows<LimitRow>(
    `SELECT id, name, metric, scope, operator, threshold, severity, cooldown_minutes, version, last_notified_at FROM limits WHERE portfolio_id = $1 AND enabled ORDER BY created_at FOR SHARE`,
    [c.portfolioId],
  )
  for (const lim of limits) {
    const spec: LimitSpec = { metric: lim.metric, scope: lim.scope, operator: lim.operator, threshold: Number(lim.threshold) }
    const ev = evaluateMetric(spec, c.set)
    const live = await t.one<AlertRow>(`SELECT * FROM alerts WHERE limit_id = $1 AND status IN ('OPEN','ACKNOWLEDGED') FOR UPDATE`, [lim.id])
    const d = decide((live?.status as 'OPEN' | 'ACKNOWLEDGED' | undefined) ?? null, spec.operator, ev.value, spec.threshold)
    if (d === 'none' || ev.value === null) continue
    const cooled = lim.last_notified_at !== null && Date.now() - lim.last_notified_at.getTime() < lim.cooldown_minutes * 60_000
    await apply(t, c, {
      kind: 'LIMIT', limitId: lim.id, limitVersion: lim.version, spec, title: titleOf(spec, ev.scopeLabel, c.currency), scopeLabel: ev.scopeLabel, severity: lim.severity,
      value: ev.value, contributors: ev.contributors, live, decision: d, suppress: cooled,
    })
    if (d === 'open' && !cooled) await t.rows('UPDATE limits SET last_notified_at = now() WHERE id = $1', [lim.id])
  }
  // Data quality is a system rule: price coverage of at least 90%.
  {
    const spec: LimitSpec = { metric: 'coverage_pct', scope: { dim: 'portfolio' }, operator: '>=', threshold: 90 }
    const live = await t.one<AlertRow>(`SELECT * FROM alerts WHERE portfolio_id = $1 AND kind = 'DATA_QUALITY' AND status IN ('OPEN','ACKNOWLEDGED') FOR UPDATE`, [c.portfolioId])
    const d = decide((live?.status as 'OPEN' | 'ACKNOWLEDGED' | undefined) ?? null, spec.operator, c.set.coveragePct, spec.threshold)
    if (d !== 'none') {
      await apply(t, c, {
        kind: 'DATA_QUALITY', limitId: null, limitVersion: null, spec, title: `Price coverage is ${c.set.coveragePct.toFixed(1)}%, below the 90% needed to trust the numbers`, scopeLabel: 'portfolio', severity: 'WARN',
        value: c.set.coveragePct, contributors: c.set.positions.filter((p) => p.stale).slice(0, 10).map((p) => ({ key: p.symbol, weight: Math.abs(p.marketValue) / c.set.nav })), live, decision: d, suppress: false,
      })
    }
  }
  // Staleness clears itself the moment a fresh snapshot arrives.
  await t.rows(
    `WITH r AS (UPDATE alerts SET status = 'RESOLVED', resolved_at = now(), resolved_by = 'system', last_evaluated_at = now() WHERE portfolio_id = $1 AND kind = 'STALE_DATA' AND status IN ('OPEN','ACKNOWLEDGED') RETURNING id)
     INSERT INTO alert_events(alert_id, type, payload) SELECT id, 'resolved', '{"reason":"a new snapshot arrived"}'::jsonb FROM r`,
    [c.portfolioId],
  )
  return (await t.one<{ n: number }>(`SELECT count(*)::int AS n FROM alerts WHERE portfolio_id = $1 AND status IN ('OPEN','ACKNOWLEDGED')`, [c.portfolioId]))!.n
}

interface Apply {
  kind: AlertRow['kind']
  limitId: string | null
  limitVersion: number | null
  spec: LimitSpec
  title: string
  scopeLabel: string
  severity: Severity
  value: number
  contributors: Contributor[]
  live: AlertRow | undefined
  decision: 'open' | 'update' | 'resolve'
  suppress: boolean
}

async function apply(t: Tx, c: EvalCtx, a: Apply): Promise<void> {
  const { spec } = a
  if (a.decision === 'open') {
    const id = newId('alt')
    const row = (await t.one<AlertRow>(
      `INSERT INTO alerts(id, workspace_id, portfolio_id, limit_id, kind, title, metric, operator, status, severity, current_value, threshold, limit_version, snapshot_id, as_of, contributors, scope_label)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'OPEN',$9,$10,$11,$12,$13,$14,$15::jsonb,$16) RETURNING *`,
      [id, c.workspaceId, c.portfolioId, a.limitId, a.kind, a.title, spec.metric, spec.operator, a.severity, a.value, spec.threshold, a.limitVersion, c.snapshotId, c.asOf, JSON.stringify(roundContribs(a.contributors)), a.scopeLabel],
    ))!
    await t.rows(`INSERT INTO alert_events(alert_id, type, payload) VALUES ($1,'opened',$2::jsonb)`, [id, JSON.stringify({ value: round(a.value), threshold: spec.threshold, as_of: c.asOf, suppressed: a.suppress })])
    if (a.suppress) await t.rows(`INSERT INTO alert_events(alert_id, type, payload) VALUES ($1,'notification_suppressed',$2::jsonb)`, [id, JSON.stringify({ reason: 'cooldown' })])
    await emit(t, c.workspaceId, 'alert.opened', payloadOf(row, c.portfolioName, { suppressed: a.suppress }))
    return
  }
  const live = a.live!
  if (a.decision === 'resolve') {
    const row = (await t.one<AlertRow>(
      `UPDATE alerts SET status = 'RESOLVED', resolved_at = now(), resolved_by = 'system', current_value = $2, last_evaluated_at = now(), snapshot_id = $3, as_of = $4 WHERE id = $1 RETURNING *`,
      [live.id, a.value, c.snapshotId, c.asOf],
    ))!
    await t.rows(`INSERT INTO alert_events(alert_id, type, payload) VALUES ($1,'resolved',$2::jsonb)`, [live.id, JSON.stringify({ value: round(a.value), threshold: spec.threshold, as_of: c.asOf })])
    await emit(t, c.workspaceId, 'alert.resolved', payloadOf(row, c.portfolioName))
    return
  }
  // update: refresh the numbers, and escalate once if the breach has grown by 20% of the threshold
  const worse = overshoot(spec.operator, a.value, spec.threshold)
  const escalate = !live.escalated && worse >= ESCALATE_AT
  const severity = escalate ? bump(live.severity) : live.severity
  const changed = Math.abs(live.current_value - a.value) > 1e-9
  const row = (await t.one<AlertRow>(
    `UPDATE alerts SET current_value = $2, last_evaluated_at = now(), snapshot_id = $3, as_of = $4, contributors = $5::jsonb, limit_version = $6, severity = $7, escalated = escalated OR $8 WHERE id = $1 RETURNING *`,
    [live.id, a.value, c.snapshotId, c.asOf, JSON.stringify(roundContribs(a.contributors)), a.limitVersion, severity, escalate],
  ))!
  if (changed) await t.rows(`INSERT INTO alert_events(alert_id, type, payload) VALUES ($1,'updated',$2::jsonb)`, [live.id, JSON.stringify({ value: round(a.value), as_of: c.asOf })])
  if (changed) await emit(t, c.workspaceId, 'alert.updated', payloadOf(row, c.portfolioName))
  if (escalate) {
    await t.rows(`INSERT INTO alert_events(alert_id, type, payload) VALUES ($1,'escalated',$2::jsonb)`, [live.id, JSON.stringify({ from: live.severity, to: severity, value: round(a.value) })])
    await emit(t, c.workspaceId, 'alert.escalated', payloadOf(row, c.portfolioName))
  }
}

// ------------------------------------------------------------------------------------------------ user actions

async function loadAlert(t: Pick<Tx, 'one'>, p: Principal, id: string, lock = false): Promise<AlertRow> {
  if (!isId('alt', id)) throw new AppError('NOT_FOUND', 'Alert not found.')
  const a = await t.one<AlertRow>(`SELECT * FROM alerts WHERE id = $1 AND workspace_id = $2${lock ? ' FOR UPDATE' : ''}`, [id, p.workspaceId])
  if (!a) throw new AppError('NOT_FOUND', 'Alert not found.')
  return a
}

async function guard(p: Principal, a: AlertRow): Promise<PortfolioRow> {
  const pf = await loadPortfolio(p, a.portfolio_id, 'view', { allowArchived: true }) // 404 when the portfolio is not yours to see
  return pf
}

/** OPEN -> ACKNOWLEDGED with a note, under a row lock. A second person acknowledging at the same moment gets a 409 that carries the current state. */
export async function acknowledgeAlert(p: Principal, id: string, note: string): Promise<AlertRow> {
  if (p.type === 'user') assertCan(p, 'ack')
  else throw new AppError('FORBIDDEN', 'API keys read alerts; acknowledging needs a signed-in analyst.')
  const text = note.trim()
  if (text.length > 1000) throw new AppError('BAD_REQUEST', 'The note is at most 1000 characters.')
  const out = await tx(async (t) => {
    const a0 = await loadAlert(t, p, id)
    const pf = await guard(p, a0)
    const a = await loadAlert(t, p, id, true)
    if (a.status !== 'OPEN') throw new AppError('CONFLICT', a.status === 'ACKNOWLEDGED' ? 'Someone already acknowledged this alert.' : 'This alert is already resolved.', { current_status: a.status, acknowledged_by: a.acknowledged_by })
    const row = (await t.one<AlertRow>(`UPDATE alerts SET status = 'ACKNOWLEDGED', acknowledged_by = $2, acknowledged_at = now(), ack_note = $3 WHERE id = $1 RETURNING *`, [id, p.id, text || null]))!
    await t.rows(`INSERT INTO alert_events(alert_id, type, actor, payload) VALUES ($1,'acknowledged',$2,$3::jsonb)`, [id, p.label, JSON.stringify({ note: text })])
    await emit(t, p.workspaceId, 'alert.acknowledged', payloadOf(row, pf.name, { by: p.label }))
    await t.rows(`INSERT INTO checklist_items(user_id, item) VALUES ($1,'ack') ON CONFLICT DO NOTHING`, [p.id])
    return row
  })
  await audit({ workspaceId: p.workspaceId, actorType: 'user', actorId: p.id, actorLabel: p.label, action: 'alert.acknowledge', target: id, metadata: { note: text } })
  return out
}

/** Manual resolve from OPEN or ACKNOWLEDGED. If the breach is still real, the next snapshot opens a new alert. */
export async function resolveAlert(p: Principal, id: string, note = ''): Promise<AlertRow> {
  if (p.type === 'user') assertCan(p, 'ack')
  else throw new AppError('FORBIDDEN', 'API keys read alerts; resolving needs a signed-in analyst.')
  const out = await tx(async (t) => {
    const a0 = await loadAlert(t, p, id)
    const pf = await guard(p, a0)
    const a = await loadAlert(t, p, id, true)
    if (a.status === 'RESOLVED') throw new AppError('CONFLICT', 'This alert is already resolved.', { current_status: a.status })
    const row = (await t.one<AlertRow>(`UPDATE alerts SET status = 'RESOLVED', resolved_at = now(), resolved_by = $2 WHERE id = $1 RETURNING *`, [id, p.label]))!
    await t.rows(`INSERT INTO alert_events(alert_id, type, actor, payload) VALUES ($1,'resolved',$2,$3::jsonb)`, [id, p.label, JSON.stringify({ manual: true, note: note.trim() })])
    await emit(t, p.workspaceId, 'alert.resolved', payloadOf(row, pf.name, { by: p.label, manual: true }))
    return row
  })
  await audit({ workspaceId: p.workspaceId, actorType: 'user', actorId: p.id, actorLabel: p.label, action: 'alert.resolve', target: id })
  return out
}

export interface AlertFilter { status?: string[]; severity?: Severity; portfolioId?: string; limit?: number; cursor?: string }

const enc = (a: { first_breached_at: Date; id: string }) => Buffer.from(`${a.first_breached_at.toISOString()}|${a.id}`).toString('base64url')

/** Newest first, keyset-paginated. Alerts on portfolios the principal cannot see are left out. */
export async function listAlerts(p: Principal, f: AlertFilter = {}): Promise<{ items: (AlertRow & { portfolio_name: string })[]; next_cursor: string | null }> {
  if (p.type === 'api_key') assertScope(p, 'alert:read')
  const limit = Math.min(Math.max(f.limit ?? 50, 1), 200)
  let after: [string, string] | null = null
  if (f.cursor) {
    const [ts, id] = Buffer.from(f.cursor, 'base64url').toString().split('|')
    if (!ts || !id || Number.isNaN(Date.parse(ts))) throw new AppError('BAD_REQUEST', 'Bad cursor.')
    after = [ts, id]
  }
  const rows = await query<AlertRow & { portfolio_name: string; pf_restricted: boolean }>(
    `SELECT a.*, p.name AS portfolio_name, p.restricted AS pf_restricted FROM alerts a JOIN portfolios p ON p.id = a.portfolio_id
      WHERE a.workspace_id = $1 AND ($2::text[] IS NULL OR a.status = ANY($2)) AND ($3::text IS NULL OR a.severity = $3) AND ($4::text IS NULL OR a.portfolio_id = $4)
        AND ($5::timestamptz IS NULL OR (a.first_breached_at, a.id) < ($5::timestamptz, $6))
      ORDER BY a.first_breached_at DESC, a.id DESC LIMIT $7`,
    [p.workspaceId, f.status?.length ? f.status.map((s) => s.toUpperCase()) : null, f.severity ?? null, f.portfolioId ?? null, after?.[0] ?? null, after?.[1] ?? '', limit + 1 + 40],
  )
  const seen: (AlertRow & { portfolio_name: string })[] = []
  for (const r of rows) {
    if ((await accessOf(p, { id: r.portfolio_id, restricted: r.pf_restricted })) === 'none') continue
    const { pf_restricted: _x, ...rest } = r
    seen.push(rest)
  }
  const items = seen.slice(0, limit)
  return { items, next_cursor: seen.length > limit ? enc(items[items.length - 1]!) : null }
}

export async function getAlert(p: Principal, id: string) {
  if (p.type === 'api_key') assertScope(p, 'alert:read')
  const a = await loadAlert({ one }, p, id)
  const pf = await guard(p, a)
  const events = await query<{ id: number; at: Date; type: string; actor: string; payload: Record<string, unknown> }>('SELECT id, at, type, actor, payload FROM alert_events WHERE alert_id = $1 ORDER BY id', [id])
  return { alert: a, portfolio: pf, events }
}

export const openAlertCount = async (workspaceId: string): Promise<number> =>
  Number((await one<{ n: number }>(`SELECT count(*)::int AS n FROM alerts WHERE workspace_id = $1 AND status = 'OPEN'`, [workspaceId]))?.n ?? 0)
