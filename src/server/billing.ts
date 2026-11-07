/** Simulated billing: plans, cards, invoices and period handling exist, but no card is ever charged and no number is stored. */
import { audit } from './audit'
import { confirmPassword } from './identity'
import type { UserRow } from './identity'
import { one, query, tx } from './db'
import { AppError } from './errors'
import { membership, requireRole } from './workspaces'
import { PLANS, PLAN_ORDER, isPlanId } from '@/lib/plans'
import type { PlanId } from '@/lib/plans'

export interface Subscription { workspace_id: string; plan: PlanId; status: 'active' | 'canceled'; period_start: Date; period_end: Date; cancel_at_period_end: boolean; scheduled_plan: PlanId | null }
export interface Card { id: string; brand: string; last4: string; exp_month: number; exp_year: number; holder: string; is_default: boolean }
export interface Invoice { id: string; number: string; plan: string; amount_cents: number; status: string; description: string; card_last4: string | null; created_at: Date }

const PERIOD_MS = 30 * 86_400_000

async function invoice(t: { one: typeof one }, ws: string, plan: PlanId, desc: string, cents: number, last4: string | null, at: Date) {
  const n = (await t.one<{ n: number }>('SELECT count(*)::int + 1 AS n FROM invoices', []))!.n
  await t.one(
    `INSERT INTO invoices(workspace_id, number, plan, amount_cents, description, card_last4, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [ws, `SN-${at.getUTCFullYear()}-${String(n).padStart(5, '0')}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`, plan, cents, desc, last4, at],
  )
}

/** Apply period rollover lazily: renew, switch to the scheduled plan, or end at period end. Safe to call on every read. */
export async function settleSubscription(workspaceId: string, now = new Date()): Promise<Subscription> {
  return tx(async (t) => {
    let sub = (await t.one<Subscription>('SELECT * FROM subscriptions WHERE workspace_id = $1 FOR UPDATE', [workspaceId]))!
    let guard = 0
    while (sub.period_end <= now && guard++ < 24) {
      let plan = sub.plan
      if (sub.cancel_at_period_end) plan = 'free'
      else if (sub.scheduled_plan) plan = sub.scheduled_plan
      const start = sub.period_end
      const end = new Date(start.getTime() + PERIOD_MS)
      const card = await t.one<{ last4: string }>('SELECT last4 FROM payment_cards WHERE workspace_id = $1 AND is_default', [workspaceId])
      if (plan !== 'free' && !card) plan = 'free' // renewal needs a card; without one the workspace drops to Free
      if (plan !== 'free') await invoice(t, workspaceId, plan, `${PLANS[plan].name} plan, renewal`, PLANS[plan].priceCents, card!.last4, start)
      sub = (await t.one<Subscription>(
        `UPDATE subscriptions SET plan = $2, status = 'active', period_start = $3, period_end = $4, cancel_at_period_end = false, scheduled_plan = NULL WHERE workspace_id = $1 RETURNING *`,
        [workspaceId, plan, start, end],
      ))!
      await t.rows('UPDATE workspaces SET plan = $2 WHERE id = $1', [workspaceId, plan])
    }
    return sub
  })
}

export async function getSubscription(workspaceId: string): Promise<Subscription> {
  return settleSubscription(workspaceId)
}

/** A downgrade must fit what the workspace already uses: portfolios, positions and limits are not removed for you. */
async function assertFits(workspaceId: string, target: PlanId): Promise<void> {
  const p = PLANS[target]
  const u = await usage(workspaceId)
  const over = [u.portfolios > p.portfolios && `${u.portfolios} portfolios (limit ${p.portfolios})`, u.positions > p.positions && `${u.positions} positions (limit ${p.positions})`, u.limits > p.limits && `${u.limits} limits (limit ${p.limits})`].filter(Boolean)
  if (over.length) throw new AppError('UNPROCESSABLE', `The ${p.name} plan does not fit what you use: ${over.join(', ')}. Remove some first.`)
}

/** Plan usage: live portfolios, positions in each portfolio's latest snapshot, and limits. */
export async function usage(workspaceId: string): Promise<{ portfolios: number; positions: number; limits: number }> {
  const r = (await one<{ portfolios: number; positions: number; limits: number }>(
    `SELECT (SELECT count(*)::int FROM portfolios WHERE workspace_id = $1 AND archived_at IS NULL) AS portfolios,
            (SELECT count(*)::int FROM holdings h WHERE h.snapshot_id IN (SELECT DISTINCT ON (s.portfolio_id) s.id FROM snapshots s JOIN portfolios p ON p.id = s.portfolio_id WHERE p.workspace_id = $1 AND p.archived_at IS NULL ORDER BY s.portfolio_id, s.as_of DESC)) AS positions,
            (SELECT count(*)::int FROM limits WHERE workspace_id = $1) AS limits`,
    [workspaceId],
  ))!
  return r
}

async function owner(user: UserRow, workspaceId: string) {
  const m = await membership(user.id, workspaceId)
  if (!m) throw new AppError('NOT_FOUND', 'Workspace not found.')
  requireRole(m.role, 'owner', 'change billing')
  return m
}

export async function changePlan(user: UserRow, workspaceId: string, target: string): Promise<{ effective: 'now' | 'period_end'; plan: PlanId }> {
  await owner(user, workspaceId)
  if (!isPlanId(target)) throw new AppError('BAD_REQUEST', 'Unknown plan.')
  const sub = await settleSubscription(workspaceId)
  if (sub.plan === target && !sub.scheduled_plan) throw new AppError('CONFLICT', `You are already on ${PLANS[target].name}.`)
  const up = PLAN_ORDER.indexOf(target) > PLAN_ORDER.indexOf(sub.plan)
  if (target !== 'free' && up) {
    const card = await one<{ last4: string }>('SELECT last4 FROM payment_cards WHERE workspace_id = $1 AND is_default', [workspaceId])
    if (!card) throw new AppError('UNPROCESSABLE', 'Add a payment card first. Billing is simulated, so any test card works.')
    await tx(async (t) => {
      await t.rows(
        `UPDATE subscriptions SET plan = $2, status = 'active', cancel_at_period_end = false, scheduled_plan = NULL, period_start = now(), period_end = now() + interval '30 days' WHERE workspace_id = $1`,
        [workspaceId, target],
      )
      await t.rows('UPDATE workspaces SET plan = $2 WHERE id = $1', [workspaceId, target])
      await invoice(t, workspaceId, target, `${PLANS[target].name} plan, upgrade`, PLANS[target].priceCents, card.last4, new Date())
    })
    await audit({ workspaceId, actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'billing.upgrade', metadata: { from: sub.plan, to: target } })
    return { effective: 'now', plan: target }
  }
  await assertFits(workspaceId, target)
  await query(`UPDATE subscriptions SET scheduled_plan = $2, cancel_at_period_end = false WHERE workspace_id = $1`, [workspaceId, target === sub.plan ? null : target])
  await audit({ workspaceId, actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'billing.downgrade', metadata: { from: sub.plan, to: target } })
  return { effective: 'period_end', plan: target }
}

export async function cancelAtPeriodEnd(user: UserRow, workspaceId: string): Promise<void> {
  await owner(user, workspaceId)
  const sub = await settleSubscription(workspaceId)
  if (sub.plan === 'free') throw new AppError('CONFLICT', 'The Free plan has nothing to cancel.')
  await assertFits(workspaceId, 'free')
  await query('UPDATE subscriptions SET cancel_at_period_end = true, scheduled_plan = NULL WHERE workspace_id = $1', [workspaceId])
  await audit({ workspaceId, actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'billing.cancel', metadata: { plan: sub.plan } })
}

export async function resumeSubscription(user: UserRow, workspaceId: string): Promise<void> {
  await owner(user, workspaceId)
  await query('UPDATE subscriptions SET cancel_at_period_end = false, scheduled_plan = NULL WHERE workspace_id = $1', [workspaceId])
  await audit({ workspaceId, actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'billing.resume' })
}

// ------------------------------------------------------------------------------------------------ cards

const luhn = (n: string) => {
  let sum = 0
  for (let i = 0; i < n.length; i++) {
    let d = Number(n[n.length - 1 - i])
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9 }
    sum += d
  }
  return sum % 10 === 0
}
const brandOf = (n: string) => (/^4/.test(n) ? 'Visa' : /^(5[1-5]|2[2-7])/.test(n) ? 'Mastercard' : /^3[47]/.test(n) ? 'Amex' : 'Card')

/** Only the brand and the last four digits are kept; the number itself is discarded immediately. */
export async function addCard(user: UserRow, workspaceId: string, input: { number: string; exp: string; holder: string }): Promise<void> {
  await owner(user, workspaceId)
  const num = input.number.replace(/[\s-]/g, '')
  if (!/^\d{13,19}$/.test(num) || !luhn(num)) throw new AppError('BAD_REQUEST', 'That card number is not valid. For the simulation use 4242 4242 4242 4242.')
  const m = /^(\d{1,2})\s*\/\s*(\d{2}|\d{4})$/.exec(input.exp.trim())
  if (!m) throw new AppError('BAD_REQUEST', 'Enter the expiry as MM/YY.')
  const month = Number(m[1])
  const year = m[2]!.length === 2 ? 2000 + Number(m[2]) : Number(m[2])
  const now = new Date()
  if (month < 1 || month > 12 || year < now.getUTCFullYear() || (year === now.getUTCFullYear() && month < now.getUTCMonth() + 1)) throw new AppError('BAD_REQUEST', 'That card has expired.')
  const holder = input.holder.trim()
  if (!holder || holder.length > 80) throw new AppError('BAD_REQUEST', 'Enter the name on the card.')
  const first = !(await one('SELECT 1 AS x FROM payment_cards WHERE workspace_id = $1', [workspaceId]))
  await query(
    'INSERT INTO payment_cards(workspace_id, brand, last4, exp_month, exp_year, holder, is_default) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [workspaceId, brandOf(num), num.slice(-4), month, year, holder, first],
  )
  await audit({ workspaceId, actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'billing.card_add', metadata: { last4: num.slice(-4) } })
}

export async function removeCard(user: UserRow, workspaceId: string, cardId: string, password: string): Promise<void> {
  await owner(user, workspaceId)
  await confirmPassword(user, password)
  const sub = await settleSubscription(workspaceId)
  const cards = await listCards(workspaceId)
  if (sub.plan !== 'free' && cards.length <= 1) throw new AppError('CONFLICT', 'Your plan needs a card. Add another first, or downgrade to Free.')
  await query('DELETE FROM payment_cards WHERE id = $1 AND workspace_id = $2', [cardId, workspaceId])
  if (!(await one('SELECT 1 AS x FROM payment_cards WHERE workspace_id = $1 AND is_default', [workspaceId]))) {
    await query('UPDATE payment_cards SET is_default = true WHERE id = (SELECT id FROM payment_cards WHERE workspace_id = $1 ORDER BY created_at LIMIT 1)', [workspaceId])
  }
  await audit({ workspaceId, actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'billing.card_remove' })
}

export const listCards = (workspaceId: string) =>
  query<Card>('SELECT id, brand, last4, exp_month, exp_year, holder, is_default FROM payment_cards WHERE workspace_id = $1 ORDER BY created_at', [workspaceId])
export const listInvoices = (workspaceId: string) =>
  query<Invoice>('SELECT id, number, plan, amount_cents, status, description, card_last4, created_at FROM invoices WHERE workspace_id = $1 ORDER BY created_at DESC', [workspaceId])
