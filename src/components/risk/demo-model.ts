import type { DashboardModel, LimitView } from './dashboard'
import { demoPortfolio, demoReadings } from '@/risk/demo'

/** The demo portfolio as a dashboard model: the landing hero and the Explore page render this. */
export function demoModel(): DashboardModel {
  const d = demoPortfolio()
  const limits: LimitView[] = demoReadings().map((r) => ({ name: r.name, metric: r.spec.metric, scopeLabel: 'scope' in r.spec && r.spec.scope.dim !== 'portfolio' ? `${r.spec.scope.dim}: ${(r.spec.scope as { bucket: string }).bucket}` : 'portfolio', operator: r.spec.operator, threshold: r.spec.threshold, value: r.value, headroom: r.headroom, status: r.status, severity: r.severity }))
  const worst = limits.some((l) => l.status === 'breach' && l.severity === 'CRITICAL') ? 'CRITICAL' : limits.some((l) => l.status === 'breach') ? 'WARN' : null
  return {
    name: d.name, asOf: d.asOf, ccy: 'USD', set: d.set, stats: d.stats, nav: d.chain.map((c) => ({ as_of: c.date, nav: c.nav, drawdown: c.dd })), limits,
    openAlerts: limits.filter((l) => l.status === 'breach').length, worst: worst as 'CRITICAL' | 'WARN' | null, animate: true,
    note: 'Demo data: fictional instruments, generated numbers, virtual funds. Computed by the same engine as your own portfolios.',
  }
}

