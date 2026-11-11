/**
 * Seeds a demo member for the browser checks and for looking around: demo@sentinel.test / the password below, verified, onboarded, with the sample
 * portfolio (150 days of history, a 15% single-position limit, and the day-2 snapshot that pushes ACME to 19% so one alert is open).
 * Usage: DATABASE_URL=postgresql://... npm run seed   (safe to run again: it does nothing if the account exists)
 */
import { one, pool, query } from '../src/server/db'
import { signUp, verifyEmail } from '../src/server/identity'
import { latestMail } from '../src/server/mail'
import { createLimit } from '../src/server/limits'
import { createPortfolio } from '../src/server/portfolios'
import { userPrincipal } from '../src/server/principal'
import { loadSample } from '../src/server/samples'
import { listWorkspaces } from '../src/server/workspaces'
import type { UserRow } from '../src/server/identity'

export const DEMO_EMAIL = 'demo@sentinel.test'
export const DEMO_PASSWORD = 'Demo-sentinel-passphrase-2027'

if (await one('SELECT 1 AS x FROM users WHERE email = $1', [DEMO_EMAIL])) {
  console.log('demo account already exists')
} else {
  const { userId } = await signUp({ name: 'Demo Analyst', email: DEMO_EMAIL, password: DEMO_PASSWORD }, { ip: 'seed', ua: 'seed' })
  await verifyEmail(new URL((await latestMail(DEMO_EMAIL))!.link!).searchParams.get('token')!)
  await query(`UPDATE users SET onboarding_done = true, onboarding_step = 4, org_name = 'Sentinel Demo', role_title = 'Analyst', use_case = 'investor' WHERE id = $1`, [userId])
  const user = (await one<UserRow>('SELECT * FROM users WHERE id = $1', [userId]))!
  const ws = (await listWorkspaces(userId))[0]!
  const p = userPrincipal(user, ws.id, 'owner')
  const pf = await createPortfolio(p, { name: 'Demo book' })
  await loadSample(p, pf.id, 'history')
  await createLimit(p, pf.id, { metric: 'max_position_weight', operator: '<=', threshold: 0.15, severity: 'WARN' })
  await createLimit(p, pf.id, { metric: 'max_drawdown', operator: '<=', threshold: 0.2, severity: 'CRITICAL' })
  await loadSample(p, pf.id, 'day2')
  console.log(`seeded ${DEMO_EMAIL} / ${DEMO_PASSWORD}`)
}
await pool().end()
