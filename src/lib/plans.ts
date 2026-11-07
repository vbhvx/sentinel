/** Plans are shared by the pricing page, the billing service and the quota checks. Billing is simulated: no money moves. */
export type PlanId = 'free' | 'pro' | 'team'

export interface Plan {
  id: PlanId
  name: string
  priceCents: number
  portfolios: number
  /** Positions across the latest snapshot of every portfolio in the workspace. */
  positions: number
  limits: number
  /** Snapshots accepted per day through the API (all portfolios). */
  snapshotsPerDay: number
  retentionDays: number
  blurb: string
  features: string[]
}

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: 'free', name: 'Free', priceCents: 0, portfolios: 2, positions: 500, limits: 10, snapshotsPerDay: 50, retentionDays: 365,
    blurb: 'For learning the measures on your own holdings.',
    features: ['2 portfolios', '500 positions', '10 limits', '1 year of history', 'API, webhooks and CSV import'],
  },
  pro: {
    id: 'pro', name: 'Pro', priceCents: 1900, portfolios: 10, positions: 5000, limits: 100, snapshotsPerDay: 500, retentionDays: 1825,
    blurb: 'For an investor or a small desk watching several books.',
    features: ['10 portfolios', '5,000 positions', '100 limits', '5 years of history', 'Everything in Free'],
  },
  team: {
    id: 'team', name: 'Team', priceCents: 7900, portfolios: 50, positions: 25000, limits: 500, snapshotsPerDay: 5000, retentionDays: 1825,
    blurb: 'For a team that shares dashboards and pushes daily snapshots.',
    features: ['50 portfolios', '25,000 positions', '500 limits', '5 years of history', 'Everything in Pro'],
  },
}

export const PLAN_ORDER: PlanId[] = ['free', 'pro', 'team']
export const isPlanId = (s: unknown): s is PlanId => s === 'free' || s === 'pro' || s === 'team'
export const money = (cents: number): string => `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`

export type Role = 'owner' | 'admin' | 'analyst' | 'viewer'
/** snapshot:write pushes holdings. risk:read reads portfolios and risk numbers. alert:read reads alerts and the alert stream. */
export type Scope = 'snapshot:write' | 'risk:read' | 'alert:read'
export const SCOPES: Scope[] = ['snapshot:write', 'risk:read', 'alert:read']

const RANK: Record<Role, number> = { viewer: 1, analyst: 2, admin: 3, owner: 4 }
export const atLeast = (role: Role, min: Role): boolean => RANK[role] >= RANK[min]
