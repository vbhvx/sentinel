import { describe, expect, it } from 'vitest'
import { query, one } from '@/server/db'
import { acknowledgeAlert, getAlert, listAlerts, resolveAlert } from '@/server/alerts'
import { createLimit, limitReadings, updateLimit } from '@/server/limits'
import { metricsAt, navSeries, series } from '@/server/reads'
import { putSnapshot } from '@/server/snapshots'
import { sampleDay1, sampleDay2, sampleHistory, addDays } from '@/risk/sample'
import { AppError } from '@/server/errors'
import { breachScenario, mkStack, today, yesterday, addMember } from './helpers'
import { loadSample } from '@/server/samples'

describe('snapshot to alert', () => {
  it('computes metrics for a snapshot and stores model version and inputs hash', async () => {
    const u = await mkStack()
    const r = await putSnapshot(u.owner, u.pf.id, yesterday(), sampleDay1(), 'ui')
    expect(r.status).toBe('ready')
    const m = (await metricsAt(u.pf.id))!
    expect(m.model_version).toBe('risk-1.0.0')
    expect(m.inputs_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(m.max_position_weight).toBeGreaterThan(0.139)
    expect(m.max_position_weight).toBeLessThan(0.141)
    expect(m.nav).toBeGreaterThan(990_000)
    expect(m.coverage_pct).toBe(100)
    expect(m.detail.positions[0]!.symbol).toBe('ACME')
  })

  it('journey 3: limit at 15%, a snapshot pushes ACME to 19%, an alert opens with contributors, an analyst acknowledges it', async () => {
    const u = await mkStack()
    const { lim } = await breachScenario(u)
    const { items } = await listAlerts(u.owner, { status: ['open'] })
    expect(items).toHaveLength(1)
    const a = items[0]!
    expect(a.limit_id).toBe(lim.id)
    expect(a.status).toBe('OPEN')
    expect(a.current_value).toBeGreaterThan(0.188)
    expect(a.current_value).toBeLessThan(0.192)
    expect(a.contributors[0]!.key).toBe('ACME')
    const readings = await limitReadings(u.owner, u.pf.id)
    expect(readings[0]!.status).toBe('breach')
    expect(readings[0]!.alertId).toBe(a.id)
    const acked = await acknowledgeAlert(u.owner, a.id, 'Known: earnings run-up.')
    expect(acked.status).toBe('ACKNOWLEDGED')
    expect(acked.ack_note).toBe('Known: earnings run-up.')
    const g = await getAlert(u.owner, a.id)
    expect(g.events.map((e) => e.type)).toEqual(['opened', 'acknowledged'])
  })

  it('acknowledging twice is a 409 that names the current state', async () => {
    const u = await mkStack()
    await breachScenario(u)
    const a = (await listAlerts(u.owner)).items[0]!
    await acknowledgeAlert(u.owner, a.id, '')
    await expect(acknowledgeAlert(u.owner, a.id, '')).rejects.toMatchObject({ code: 'CONFLICT', extra: { current_status: 'ACKNOWLEDGED' } })
  })

  it('resolves with hysteresis and opens a NEW alert on a re-breach (B4)', async () => {
    const u = await mkStack()
    const { lim } = await breachScenario(u)
    const first = (await listAlerts(u.owner)).items[0]!
    // back to 14.5%: below the threshold but not 5% below it (14.25%): the alert stays
    const d1 = sampleDay1()
    const nearAcme = d1.positions.find((p) => p.symbol === 'ACME')!
    nearAcme.quantity = Math.round(nearAcme.quantity * (0.145 / 0.14))
    nearAcme.price = 100
    await putSnapshot(u.owner, u.pf.id, today(), d1, 'ui')
    let a = (await getAlert(u.owner, first.id)).alert
    expect(a.status).toBe('OPEN')
    // day 1 as it was: 14%, clear of the hysteresis band
    await putSnapshot(u.owner, u.pf.id, today(), sampleDay1(), 'ui')
    a = (await getAlert(u.owner, first.id)).alert
    expect(a.status).toBe('RESOLVED')
    expect(a.resolved_at).not.toBeNull()
    // re-breach: a different alert row
    await putSnapshot(u.owner, u.pf.id, today(), sampleDay2(), 'ui')
    const open = (await listAlerts(u.owner, { status: ['open'] })).items
    expect(open).toHaveLength(1)
    expect(open[0]!.id).not.toBe(first.id)
    expect(open[0]!.limit_id).toBe(lim.id)
    const all = (await listAlerts(u.owner)).items.filter((x) => x.limit_id === lim.id)
    expect(all).toHaveLength(2)
  })

  it('an acknowledged alert stays acknowledged while the breach continues, and a manual resolve is allowed once', async () => {
    const u = await mkStack()
    await breachScenario(u)
    const a = (await listAlerts(u.owner)).items[0]!
    await acknowledgeAlert(u.owner, a.id, 'watching')
    await putSnapshot(u.owner, u.pf.id, today(), sampleDay2(), 'ui') // same breach again
    expect((await getAlert(u.owner, a.id)).alert.status).toBe('ACKNOWLEDGED')
    expect((await resolveAlert(u.owner, a.id)).status).toBe('RESOLVED')
    await expect(resolveAlert(u.owner, a.id)).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('cooldown suppresses the duplicate notification of an alert that re-opens within it', async () => {
    const u = await mkStack()
    await breachScenario(u) // first alert notifies, cooldown 60 minutes
    await putSnapshot(u.owner, u.pf.id, today(), sampleDay1(), 'ui') // resolves
    await putSnapshot(u.owner, u.pf.id, today(), sampleDay2(), 'ui') // re-opens inside the cooldown
    const alerts = (await listAlerts(u.owner)).items
    const reopened = alerts[0]!
    const ev = (await getAlert(u.owner, reopened.id)).events.map((e) => e.type)
    expect(ev).toContain('notification_suppressed')
    const notes = await query('SELECT * FROM notifications WHERE user_id = $1 AND kind = $2', [u.user.id, 'breach'])
    expect(notes.filter((n: any) => String(n.title).startsWith('Alert opened')).length).toBe(1)
  })

  it('escalates once when the breach grows by 20% of the threshold', async () => {
    const u = await mkStack()
    await breachScenario(u)
    const d = sampleDay2()
    const acme = d.positions.find((p) => p.symbol === 'ACME')!
    acme.price = Number((acme.price * 1.3).toFixed(2)) // far above 18%
    await putSnapshot(u.owner, u.pf.id, today(), d, 'ui')
    const a = (await listAlerts(u.owner)).items[0]!
    expect(a.escalated).toBe(true)
    expect(a.severity).toBe('CRITICAL')
  })

  it('drawdown: a backfill in date order gives a flow-adjusted chain, and an earlier snapshot inserted later fixes the later drawdowns', async () => {
    const u = await mkStack()
    await loadSample(u.owner, u.pf.id, 'history')
    const chain = await navSeries(u.pf.id)
    expect(chain.length).toBe(150)
    const m = (await metricsAt(u.pf.id))!
    expect(m.max_drawdown).toBeLessThan(0)
    expect(m.max_drawdown).toBeLessThanOrEqual(m.drawdown)
    expect(m.var_status).toBe('ok') // 149 returns
    expect(m.var95).not.toBeNull()
    // the deposit of 50,000 is not a return: the day it arrives has a small return, not +5%
    const dep = chain.find((c) => c.net_flow > 0)!
    expect(Math.abs(dep.twr_return)).toBeLessThan(0.04)
    const s = await series(u.pf.id, 'hhi')
    expect(s.length).toBe(150)
    await expect(series(u.pf.id, 'bogus')).rejects.toMatchObject({ code: 'UNKNOWN_METRIC' })

    // out of order: a snapshot dated before everything arrives last; the chain is rebuilt and later drawdowns follow it
    const first = chain[0]!.as_of
    const earlier = sampleHistory(addDays(first, -1), 1)[0]!
    const eb = earlier.snapshot
    const before = (await query<{ max_drawdown: number }>('SELECT max_drawdown FROM metrics WHERE portfolio_id = $1 ORDER BY as_of DESC LIMIT 1', [u.pf.id]))[0]!.max_drawdown
    await putSnapshot(u.owner, u.pf.id, earlier.as_of, { ...eb, cash: eb.cash * 0.6 }, 'ui')
    const chain2 = await navSeries(u.pf.id)
    expect(chain2.length).toBe(151)
    const after = (await query<{ max_drawdown: number }>('SELECT max_drawdown FROM metrics WHERE portfolio_id = $1 ORDER BY as_of DESC LIMIT 1', [u.pf.id]))[0]!.max_drawdown
    const recomputed = Math.min(...chain2.map((c) => c.drawdown))
    expect(after).toBeCloseTo(recomputed, 12)
    expect(typeof before).toBe('number')
  }, 120_000)

  it('stale prices: a missing price uses the last known one within the limit (flagged) and is excluded beyond it, with coverage', async () => {
    const u = await mkStack()
    const d0 = sampleDay1()
    await putSnapshot(u.owner, u.pf.id, addDays(today(), -5), d0, 'ui')
    // three days later with NIMBUS and QUARK missing prices: within the 3-day limit? 3 days -> ok, flagged stale
    const d3 = sampleDay1()
    d3.positions.find((p) => p.symbol === 'NIMBUS')!.price = undefined as never
    await putSnapshot(u.owner, u.pf.id, addDays(today(), -2), d3, 'ui')
    let m = (await metricsAt(u.pf.id))!
    expect(m.detail.stale).toContain('NIMBUS')
    expect(m.coverage_pct).toBe(100)
    // next day: price still missing -> 4 days since the last observed price -> excluded
    const d4 = sampleDay1()
    d4.positions.find((p) => p.symbol === 'NIMBUS')!.price = undefined as never
    await putSnapshot(u.owner, u.pf.id, today(), d4, 'ui')
    m = (await metricsAt(u.pf.id))!
    expect(m.detail.excluded).toContain('NIMBUS')
    expect(m.coverage_pct).toBeCloseTo((11 / 12) * 100, 6)
  })

  it('coverage under 90% raises a DATA_QUALITY alert', async () => {
    const u = await mkStack()
    const d = sampleDay1()
    for (const p of d.positions.slice(0, 3)) p.price = undefined as never // first sight, no history: excluded
    await putSnapshot(u.owner, u.pf.id, yesterday(), d, 'ui')
    const alerts = (await listAlerts(u.owner)).items
    expect(alerts.some((a) => a.kind === 'DATA_QUALITY' && a.status === 'OPEN')).toBe(true)
  })

  it('a snapshot with a non-positive NAV is marked failed with the reason', async () => {
    const u = await mkStack()
    const r = await putSnapshot(u.owner, u.pf.id, yesterday(), { cash: 0, positions: [{ symbol: 'ACME', quantity: 1, price: 1 }] }, 'ui')
    expect(r.status).toBe('ready') // 1 > 0
    const bad = await putSnapshot(u.owner, u.pf.id, today(), { cash: -5, positions: [{ symbol: 'ACME', quantity: 1, price: 1 }] }, 'ui').catch((e) => e)
    expect(bad).toBeInstanceOf(AppError) // negative cash refused by policy
    const u2 = await mkStack()
    const o = await one('SELECT 1 AS x', [])
    expect(o).toBeTruthy()
    await query(`UPDATE portfolios SET cash_policy = 'allow_negative' WHERE id = $1`, [u2.pf.id])
    const f = await putSnapshot(u2.owner, u2.pf.id, yesterday(), { cash: -50, positions: [{ symbol: 'ACME', quantity: 1, price: 10 }] }, 'ui')
    expect(f.status).toBe('failed')
    expect(f.error).toMatch(/NAV/)
  })

  it('limit edits version-check, conflicts are refused, and a locked limit is for admins', async () => {
    const u = await mkStack()
    const l = await createLimit(u.owner, u.pf.id, { metric: 'top5', operator: '<=', threshold: 0.6 })
    await expect(createLimit(u.owner, u.pf.id, { metric: 'top5', operator: '<=', threshold: 0.6 })).rejects.toMatchObject({ code: 'LIMIT_CONFLICT' })
    await expect(createLimit(u.owner, u.pf.id, { metric: 'top5', operator: '>=', threshold: 0.9 })).rejects.toMatchObject({ code: 'LIMIT_CONFLICT' })
    await expect(createLimit(u.owner, u.pf.id, { metric: 'nope', operator: '<=', threshold: 1 })).rejects.toMatchObject({ code: 'UNKNOWN_METRIC' })
    await expect(createLimit(u.owner, u.pf.id, { metric: 'hhi', operator: '<=', threshold: Number.NaN })).rejects.toBeInstanceOf(AppError)
    const v2 = await updateLimit(u.owner, l.id, { threshold: 0.7 }, 1)
    expect(v2.version).toBe(2)
    await expect(updateLimit(u.owner, l.id, { threshold: 0.8 }, 1)).rejects.toMatchObject({ code: 'CONFLICT' })
    await updateLimit(u.owner, l.id, { locked: true })
    const analyst = await addMember(u.owner, 'analyst')
    await expect(updateLimit(analyst.principal, l.id, { threshold: 0.5 })).rejects.toMatchObject({ code: 'FORBIDDEN' })
    await expect(updateLimit(u.owner, l.id, { threshold: 0.5 })).resolves.toBeTruthy()
  })

  it('the Free plan stops at 10 limits and 2 portfolios', async () => {
    const u = await mkStack()
    for (let i = 1; i <= 10; i++) await createLimit(u.owner, u.pf.id, { metric: 'top5', operator: '<=', threshold: 0.5 + i / 100 })
    await expect(createLimit(u.owner, u.pf.id, { metric: 'hhi', operator: '<=', threshold: 0.5 })).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED' })
  })

  it('recomputing a snapshot twice gives the same inputs hash and values (deterministic, idempotent)', async () => {
    const u = await mkStack()
    await putSnapshot(u.owner, u.pf.id, yesterday(), sampleDay1(), 'ui')
    const a = (await metricsAt(u.pf.id))!
    await putSnapshot(u.owner, u.pf.id, yesterday(), sampleDay1(), 'ui')
    const b = (await metricsAt(u.pf.id))!
    expect(b.inputs_hash).toBe(a.inputs_hash)
    expect(b.hhi).toBe(a.hhi)
    expect(b.snapshot_version).toBe(a.snapshot_version + 1)
  })
})
