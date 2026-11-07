import type { AlertRow } from './alerts'
import type { LimitRow } from './limits'
import type { PortfolioRow } from './portfolios'
import type { MetricsRow, SnapshotRow } from './reads'
import { round } from '@/risk/metrics'

/** Money leaves the API as decimal strings (2 dp); ratios are JSON numbers rounded to 6 dp (derived analytics, not money). */
export const money = (x: number | string): string => Number(x).toFixed(2)
const r6 = (x: number | null | undefined) => (x === null || x === undefined ? null : round(x, 6))

export const portfolioJson = (p: PortfolioRow) => ({
  id: p.id, name: p.name, base_currency: p.base_currency, allow_short: p.allow_short, cash_policy: p.cash_policy, stale_limit_days: p.stale_limit_days,
  restricted: p.restricted, created_at: p.created_at, archived_at: p.archived_at,
})

export const snapshotJson = (s: Pick<SnapshotRow, 'id' | 'as_of' | 'source' | 'net_flow' | 'cash' | 'version' | 'status' | 'error' | 'updated_at'> & { positions?: number; nav?: number | null }) => ({
  id: s.id, as_of: s.as_of, source: s.source, cash: money(s.cash), net_flow: money(s.net_flow), version: s.version, status: s.status, error: s.error,
  ...(s.positions !== undefined ? { positions: s.positions } : {}), ...(s.nav !== undefined ? { nav: s.nav === null ? null : money(s.nav) } : {}), updated_at: s.updated_at,
})

export const metricsJson = (m: MetricsRow, alertsOpen = 0) => ({
  as_of: m.as_of, nav: money(m.nav), gross: money(m.gross), net: money(m.net), long: money(m.long_mv), short: money(m.short_mv), leverage: r6(m.leverage),
  top1: r6(m.top1), top3: r6(m.top3), top5: r6(m.top5), top10: r6(m.top10), hhi: r6(m.hhi), effective_n: r6(m.effective_n), sector_hhi: r6(m.sector_hhi), asset_hhi: r6(m.asset_hhi),
  max_position_weight: r6(m.max_position_weight), drawdown: r6(m.drawdown), max_drawdown: r6(m.max_drawdown), var95: r6(m.var95), var99: r6(m.var99),
  var_status: m.var_status, var_note: 'historical, simplified', alerts_open: alertsOpen, coverage_pct: round(m.coverage_pct, 2), model_version: m.model_version, inputs_hash: m.inputs_hash,
  snapshot_id: m.snapshot_id,
})

export const limitJson = (l: LimitRow) => ({
  id: l.id, portfolio_id: l.portfolio_id, name: l.name, metric: l.metric, scope: l.scope, operator: l.operator, threshold: Number(l.threshold), severity: l.severity,
  cooldown_minutes: l.cooldown_minutes, enabled: l.enabled, locked: l.locked, version: l.version, created_at: l.created_at,
})

export const alertJson = (a: AlertRow & { portfolio_name?: string }) => ({
  id: a.id, portfolio_id: a.portfolio_id, portfolio_name: a.portfolio_name, limit_id: a.limit_id, kind: a.kind, title: a.title, metric: a.metric, operator: a.operator, status: a.status,
  severity: a.severity, first_breached_at: a.first_breached_at, last_evaluated_at: a.last_evaluated_at, current_value: r6(a.current_value), threshold: r6(a.threshold), as_of: a.as_of,
  acknowledged_at: a.acknowledged_at, ack_note: a.ack_note, resolved_at: a.resolved_at, escalated: a.escalated, contributors: a.contributors, scope: a.scope_label,
})
