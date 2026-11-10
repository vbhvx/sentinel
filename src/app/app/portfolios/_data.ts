import 'server-only'
import { cache } from 'react'
import { notFound } from 'next/navigation'
import { AppError } from '@/server/errors'
import { loadPortfolio } from '@/server/portfolios'
import type { PortfolioRow } from '@/server/portfolios'
import { userPrincipal } from '@/server/principal'
import type { Principal } from '@/server/principal'
import { limitReadings } from '@/server/limits'
import { metricsAt, navSeries, newestSnapshot, toMetricSet } from '@/server/reads'
import type { MetricsRow, SnapshotRow } from '@/server/reads'
import { one } from '@/server/db'
import { requireViewer } from '@/server/session'
import type { Viewer } from '@/server/session'
import type { DashboardModel, LimitView } from '@/components/risk/dashboard'
import type { Sev } from '@/components/ui/bits'
import type { MetricSet } from '@/risk/types'

export interface PortfolioCtx {
  v: Viewer
  p: Principal
  pf: PortfolioRow
  canEdit: boolean
  newest: SnapshotRow | undefined
  m: MetricsRow | undefined
  set: MetricSet | undefined
}

/** Everything a portfolio page needs. An id that is not yours (or does not exist) is a 404, never a hint. */
export const portfolioCtx = cache(async (id: string): Promise<PortfolioCtx> => {
  const v = await requireViewer()
  const p = userPrincipal(v.user, v.ws.id, v.ws.role)
  let pf: PortfolioRow
  try {
    pf = await loadPortfolio(p, id, 'view', { allowArchived: true })
  } catch (e) {
    if (e instanceof AppError && e.code === 'NOT_FOUND') notFound()
    throw e
  }
  let canEdit = false
  try { await loadPortfolio(p, id, 'edit', { allowArchived: true }); canEdit = !pf.archived_at } catch { /* view only */ }
  const [newest, m] = await Promise.all([newestSnapshot(id), metricsAt(id)])
  return { v, p, pf, canEdit, newest, m, set: m ? toMetricSet(m) : undefined }
})

export async function dashboardModel(c: PortfolioCtx): Promise<DashboardModel | null> {
  if (!c.m || !c.set) return null
  const [readings, nav, alerts] = await Promise.all([
    limitReadings(c.p, c.pf.id),
    navSeries(c.pf.id),
    one<{ n: number; worst: Sev | null }>(`SELECT count(*)::int AS n, (ARRAY['INFO','WARN','CRITICAL'])[max(CASE severity WHEN 'INFO' THEN 1 WHEN 'WARN' THEN 2 ELSE 3 END)] AS worst FROM alerts WHERE portfolio_id = $1 AND status IN ('OPEN','ACKNOWLEDGED')`, [c.pf.id]),
  ])
  const limits: LimitView[] = readings.filter((l) => l.enabled).map((l) => ({
    id: l.id, name: l.name, metric: l.metric, scopeLabel: l.scopeLabel, operator: l.operator, threshold: Number(l.threshold), value: l.value, headroom: l.headroom, status: l.status, severity: l.severity, alertId: l.alertId,
  }))
  return {
    name: c.pf.name, asOf: c.m.as_of, ccy: c.pf.base_currency, set: c.set, stats: c.m.detail.drawdown, nav: nav.map((n) => ({ as_of: n.as_of, nav: n.nav, drawdown: n.drawdown })), limits,
    base: `/app/portfolios/${c.pf.id}`, openAlerts: alerts?.n ?? 0, worst: alerts?.worst ?? null,
  }
}
