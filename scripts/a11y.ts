/**
 * Runs axe-core (WCAG 2.0/2.1/2.2 A and AA rules) against every page, logged out and as the seeded demo member, at desktop and phone width.
 *   BASE_URL=http://localhost:3163 npx tsx scripts/a11y.ts      (run `npm run seed` first; PLAYWRIGHT_CHROMIUM overrides the browser)
 * Exits 1 if any violation is found. Automated rules only: they do not replace a keyboard and screen-reader pass.
 */
import { chromium } from 'playwright-core'
import type { Page } from 'playwright-core'
import { readFileSync } from 'node:fs'

const base = (process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '')
const axe = readFileSync(new URL('../node_modules/axe-core/axe.min.js', import.meta.url), 'utf8')
const b = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM, headless: true } : { headless: true })
let bad = 0
let views = 0

async function run(p0: Page, path: string, label: string) {
  const p = await p0.context().newPage() // a fresh page per view keeps one heavy page from affecting the next
  await p.goto(base + path, { waitUntil: 'networkidle' })
  await p.addScriptTag({ content: axe })
  const r = await p.evaluate(async () =>
    (await (window as any).axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] })).violations.map((v: any) => ({ id: v.id, n: v.nodes.length, impact: v.impact, ex: v.nodes[0].target.join(' ').slice(0, 100) })),
  )
  views++
  console.log(label.padEnd(7), path.padEnd(60), r.length ? JSON.stringify(r) : 'clean')
  bad += r.length
  await p.close()
}

for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  const ctx = await b.newContext({ viewport })
  const p = await ctx.newPage()
  for (const x of ['/', '/explore', '/pricing', '/about', '/contact', '/docs', '/docs/metrics', '/docs/limits-alerts', '/docs/snapshots-api', '/docs/webhooks', '/docs/api-reference', '/login', '/signup', '/signup?plan=pro', '/reset']) await run(p, x, label)

  await p.goto(base + '/login')
  await p.getByLabel('Email').fill('demo@sentinel.test')
  await p.getByLabel('Password').fill('Demo-sentinel-passphrase-2027')
  await p.getByRole('button', { name: 'Log in' }).click()
  await p.waitForURL(/\/app$/)
  const pf = /^\/app\/portfolios\/pf_[0-9a-z]{26}/.exec((await p.locator('a[href^="/app/portfolios/pf_"]').first().getAttribute('href'))!)![0]
  const alert = (await (await p.goto(base + '/app/alerts')) && (await p.locator('a[href^="/app/alerts/alt_"]').first().getAttribute('href')))!
  const snap = (await (await p.goto(base + pf + '/history')) && (await p.locator(`a[href^="${pf}/history/snap_"]`).first().getAttribute('href')))!
  const pages = ['/app', '/app/portfolios', pf, `${pf}/exposure`, `${pf}/concentration`, `${pf}/drawdown`, `${pf}/limits`, `${pf}/holdings`, `${pf}/history`, snap, `${pf}/import`, `${pf}/settings`,
    '/app/alerts', alert, '/app/classifications', '/app/analytics', '/app/audit', '/app/notifications', '/app/inbox', '/app/help', '/app/profile',
    '/app/settings', '/app/settings/workspaces', '/app/settings/members', '/app/settings/billing', '/app/settings/security']
  for (const x of pages) await run(p, x, label)
  await ctx.close()
}
await b.close()
console.log(`${views} page views checked, ${bad} violation(s)`)
process.exit(bad ? 1 : 0)
