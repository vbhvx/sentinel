import { z } from 'zod'
import { audit } from './audit'
import { one, query, tx } from './db'
import { AppError } from './errors'
import { confirmPassword } from './identity'
import { isId, newId } from './ids'
import { assertCan, assertScope, can } from './principal'
import type { Principal } from './principal'
import { usage } from './billing'
import { PLANS } from '@/lib/plans'
import type { PlanId, Role } from '@/lib/plans'

export interface PortfolioRow {
  id: string
  workspace_id: string
  name: string
  base_currency: 'USD' | 'EUR' | 'GBP'
  allow_short: boolean
  cash_policy: 'no_margin' | 'allow_negative'
  stale_limit_days: number
  restricted: boolean
  created_by: string | null
  created_at: Date
  archived_at: Date | null
}

export type Access = 'none' | 'view' | 'edit'

/**
 * Portfolio-level access (ABAC on top of roles). Owners and admins always have full access. Viewers can only look, and analysts edit.
 * A restricted portfolio additionally needs a grant for anyone below admin: `view` or `edit` (a viewer never exceeds `view`).
 * API keys act for the whole workspace and are not affected by the restriction flag.
 */
export async function accessOf(p: Principal, pf: Pick<PortfolioRow, 'id' | 'restricted'>): Promise<Access> {
  if (p.type === 'api_key') return 'edit'
  const role = p.role as Role
  if (role === 'owner' || role === 'admin') return 'edit'
  let level: Access = role === 'analyst' ? 'edit' : 'view'
  if (pf.restricted) {
    const g = await one<{ level: 'view' | 'edit' }>('SELECT level FROM portfolio_access WHERE portfolio_id = $1 AND user_id = $2', [pf.id, p.id])
    if (!g) return 'none'
    if (g.level === 'view') level = 'view'
  }
  return level
}

/** Load a portfolio the principal may see (or edit). Anything else, including another workspace's id, is the same 404. */
export async function loadPortfolio(p: Principal, id: string, need: 'view' | 'edit' = 'view', opts: { allowArchived?: boolean } = {}): Promise<PortfolioRow> {
  if (!isId('pf', id)) throw new AppError('NOT_FOUND', 'Portfolio not found.')
  const pf = await one<PortfolioRow>('SELECT * FROM portfolios WHERE id = $1 AND workspace_id = $2', [id, p.workspaceId])
  if (!pf || (pf.archived_at && !opts.allowArchived)) throw new AppError('NOT_FOUND', 'Portfolio not found.')
  const a = await accessOf(p, pf)
  if (a === 'none') throw new AppError('NOT_FOUND', 'Portfolio not found.')
  if (need === 'edit') {
    if (p.type === 'user') assertCan(p, 'edit')
    if (a !== 'edit') throw new AppError('FORBIDDEN', 'You can view this portfolio but not edit it.')
  }
  return pf
}

export async function listPortfolios(p: Principal, opts: { archived?: boolean } = {}): Promise<PortfolioRow[]> {
  const rows = await query<PortfolioRow>(
    `SELECT * FROM portfolios WHERE workspace_id = $1 AND ((archived_at IS NULL) <> $2) ORDER BY created_at`,
    [p.workspaceId, !!opts.archived],
  )
  const out: PortfolioRow[] = []
  for (const r of rows) if ((await accessOf(p, r)) !== 'none') out.push(r)
  return out
}

const createSchema = z.object({
  name: z.string().trim().min(1, 'Name the portfolio.').max(80),
  base_currency: z.enum(['USD', 'EUR', 'GBP']).default('USD'),
  allow_short: z.boolean().default(false),
  cash_policy: z.enum(['no_margin', 'allow_negative']).default('no_margin'),
  stale_limit_days: z.number().int().min(0).max(30).default(3),
}).strict()

export type PortfolioInput = z.input<typeof createSchema>

export async function createPortfolio(p: Principal, input: PortfolioInput): Promise<PortfolioRow> {
  if (p.type === 'user') assertCan(p, 'edit')
  else assertScope(p, 'snapshot:write')
  const parsed = createSchema.safeParse(input)
  if (!parsed.success) throw new AppError('BAD_REQUEST', parsed.error.issues[0]!.message)
  const d = parsed.data
  const ws = await one<{ plan: PlanId }>('SELECT plan FROM workspaces WHERE id = $1', [p.workspaceId])
  const row = await tx(async (t) => {
    await t.rows('SELECT id FROM workspaces WHERE id = $1 FOR UPDATE', [p.workspaceId])
    const n = (await t.one<{ n: number }>('SELECT count(*)::int AS n FROM portfolios WHERE workspace_id = $1 AND archived_at IS NULL', [p.workspaceId]))!.n
    if (n >= PLANS[ws!.plan].portfolios) throw new AppError('QUOTA_EXCEEDED', `The ${PLANS[ws!.plan].name} plan allows ${PLANS[ws!.plan].portfolios} portfolios. Archive one or upgrade.`)
    if (await t.one('SELECT 1 AS x FROM portfolios WHERE workspace_id = $1 AND lower(name) = lower($2) AND archived_at IS NULL', [p.workspaceId, d.name])) throw new AppError('CONFLICT', 'A portfolio with that name already exists.')
    return (await t.one<PortfolioRow>(
      `INSERT INTO portfolios(id, workspace_id, name, base_currency, allow_short, cash_policy, stale_limit_days, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [newId('pf'), p.workspaceId, d.name, d.base_currency, d.allow_short, d.cash_policy, d.stale_limit_days, p.type === 'user' ? p.id : null],
    ))!
  })
  await audit({ workspaceId: p.workspaceId, actorType: p.type, actorId: p.id, actorLabel: p.label, action: 'portfolio.create', target: row.id, metadata: { name: row.name } })
  return row
}

export async function updatePortfolio(p: Principal, id: string, patch: Partial<PortfolioInput> & { restricted?: boolean }): Promise<PortfolioRow> {
  const pf = await loadPortfolio(p, id, 'edit')
  const parsed = createSchema.partial().extend({ restricted: z.boolean().optional() }).strict().safeParse(patch)
  if (!parsed.success) throw new AppError('BAD_REQUEST', parsed.error.issues[0]!.message)
  const d = parsed.data
  if (d.restricted !== undefined && d.restricted !== pf.restricted && !can(p, 'manage')) throw new AppError('FORBIDDEN', 'Only admins change who can see a portfolio.')
  const r = (await one<PortfolioRow>(
    `UPDATE portfolios SET name = COALESCE($2, name), allow_short = COALESCE($3, allow_short), cash_policy = COALESCE($4, cash_policy),
            stale_limit_days = COALESCE($5, stale_limit_days), restricted = COALESCE($6, restricted) WHERE id = $1 RETURNING *`,
    [id, d.name ?? null, d.allow_short ?? null, d.cash_policy ?? null, d.stale_limit_days ?? null, d.restricted ?? null],
  ))!
  await audit({ workspaceId: p.workspaceId, actorType: p.type, actorId: p.id, actorLabel: p.label, action: 'portfolio.update', target: id, metadata: d })
  return r
}

export async function setArchived(p: Principal, id: string, archived: boolean): Promise<void> {
  const pf = await loadPortfolio(p, id, 'edit', { allowArchived: true })
  if (archived === !!pf.archived_at) return
  if (!archived) {
    const ws = await one<{ plan: PlanId }>('SELECT plan FROM workspaces WHERE id = $1', [p.workspaceId])
    const u = await usage(p.workspaceId)
    if (u.portfolios >= PLANS[ws!.plan].portfolios) throw new AppError('QUOTA_EXCEEDED', 'Restoring would exceed the portfolio limit of your plan.')
  }
  await query('UPDATE portfolios SET archived_at = CASE WHEN $2 THEN now() ELSE NULL END WHERE id = $1', [id, archived])
  await audit({ workspaceId: p.workspaceId, actorType: p.type, actorId: p.id, actorLabel: p.label, action: archived ? 'portfolio.archive' : 'portfolio.restore', target: id })
}

/** Permanent deletion: only an archived portfolio (soft delete first), and only with the password again (fresh re-authentication). */
export async function deletePortfolio(p: Principal, id: string, password: string): Promise<void> {
  if (p.type !== 'user' || !p.user) throw new AppError('FORBIDDEN', 'Deleting a portfolio needs a signed-in session.')
  const pf = await loadPortfolio(p, id, 'edit', { allowArchived: true })
  if (!can(p, 'manage')) throw new AppError('FORBIDDEN', 'Only admins and the owner delete portfolios.')
  await confirmPassword(p.user, password)
  if (!pf.archived_at) throw new AppError('CONFLICT', 'Archive the portfolio first. Deleting is permanent and only archived portfolios can be deleted.')
  await query('DELETE FROM portfolios WHERE id = $1', [id])
  await audit({ workspaceId: p.workspaceId, actorType: 'user', actorId: p.id, actorLabel: p.label, action: 'portfolio.delete', target: id, metadata: { name: pf.name } })
}

export async function listAccess(p: Principal, id: string) {
  await loadPortfolio(p, id)
  return query<{ user_id: string; name: string; email: string; role: Role; level: 'view' | 'edit' | null }>(
    `SELECT m.user_id, u.name, u.email, m.role, a.level FROM memberships m JOIN users u ON u.id = m.user_id
       LEFT JOIN portfolio_access a ON a.portfolio_id = $2 AND a.user_id = m.user_id WHERE m.workspace_id = $1 ORDER BY u.name`,
    [p.workspaceId, id],
  )
}

export async function setAccess(p: Principal, id: string, userId: string, level: 'view' | 'edit' | 'none'): Promise<void> {
  assertCan(p, 'manage')
  await loadPortfolio(p, id, 'view', { allowArchived: true })
  const m = await one<{ role: Role }>('SELECT role FROM memberships WHERE workspace_id = $1 AND user_id = $2', [p.workspaceId, userId])
  if (!m) throw new AppError('NOT_FOUND', 'That person is not a member of this workspace.')
  if (level === 'none') await query('DELETE FROM portfolio_access WHERE portfolio_id = $1 AND user_id = $2', [id, userId])
  else await query(`INSERT INTO portfolio_access(portfolio_id, user_id, level) VALUES ($1,$2,$3) ON CONFLICT (portfolio_id, user_id) DO UPDATE SET level = EXCLUDED.level`, [id, userId, level])
  await audit({ workspaceId: p.workspaceId, actorType: p.type, actorId: p.id, actorLabel: p.label, action: 'portfolio.access', target: id, metadata: { user: userId, level } })
}
