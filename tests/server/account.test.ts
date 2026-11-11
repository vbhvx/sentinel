import { randomUUID } from 'node:crypto'
import * as OTPAuth from 'otpauth'
import { describe, expect, it } from 'vitest'
import { one, query } from '@/server/db'
import { decrypt } from '@/server/crypto'
import {
  beginTotpSetup, completeMfa, confirmTotpSetup, deactivateAccount, deleteAccount, disableTotp, issueOAuthCode, lifecycleSweep, logIn, oauthSignIn, pkceChallenge,
  redeemOAuthCode, requestPasswordReset, resetPassword, resolveSession, sendEmailOtp, sendVerification, setEmailOtp, signUp, verifyEmail,
} from '@/server/identity'
import type { UserRow } from '@/server/identity'
import { latestMail } from '@/server/mail'
import { AppError } from '@/server/errors'
import { createApiKey, authenticateKey } from '@/server/apikeys'
import { createWebhook, assertSafeWebhookUrl, deliverDue, RETRY_SCHEDULE_MS, sign, sendTestEvent } from '@/server/webhooks'
import { deletePortfolio, loadPortfolio, listPortfolios, setArchived, createPortfolio } from '@/server/portfolios'
import { listAlerts } from '@/server/alerts'
import { dispatchOutbox } from '@/server/dispatcher'
import { createLimit, updateLimit } from '@/server/limits'
import { exportMetricsCsv } from '@/server/analysis'
import { resetLimits } from '@/server/ratelimit'
import { safeNext } from '@/server/session'
import { clientIp } from '@/server/clientip'
import { addMember, breachScenario, ctx, mkKey, mkStack, mkUser, PASSWORD } from './helpers'

const fails = async (p: Promise<unknown>, code?: string) => {
  const e = await p.then(() => null, (x) => x)
  expect(e, 'expected a rejection').toBeInstanceOf(AppError)
  if (code) expect((e as AppError).code).toBe(code)
}
const codeNow = (secret: string, email: string) => new OTPAuth.TOTP({ issuer: 'Sentinel', label: email, algorithm: 'SHA1', digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(secret) }).generate()

describe('sign up and verification', () => {
  it('needs only an email and a password (the name is optional), logs in at once and sends a 24 hour link that does not block', async () => {
    resetLimits()
    const email = `n-${randomUUID().slice(0, 8)}@example.test`
    const r = await signUp({ name: '', email, password: PASSWORD, plan: 'pro' }, ctx)
    const s = await resolveSession(r.sessionToken)
    expect(s?.user.name).toBe(email.split('@')[0])
    expect(s?.user.signup_plan).toBe('pro')
    expect(s?.user.email_verified_at).toBeNull()
    const mail = (await latestMail(email))!
    expect(mail.link).toContain('/verify?token=')
    const tok = await one<{ hours: number }>(`SELECT EXTRACT(EPOCH FROM (expires_at - created_at))/3600 AS hours FROM email_tokens WHERE user_id = $1 AND purpose = 'verify'`, [r.userId])
    expect(Math.round(tok!.hours)).toBe(24)
    const token = new URL(mail.link!).searchParams.get('token')!
    expect(await verifyEmail(token)).toBe(true)
    expect(await verifyEmail(token)).toBe(false) // one use
  })

  it('refuses a duplicate email, a short password and a breached one', async () => {
    const u = await mkUser()
    resetLimits()
    await fails(signUp({ name: 'x', email: u.email, password: PASSWORD }, ctx), 'CONFLICT')
    await fails(signUp({ name: 'x', email: 'a@example.test', password: 'short' }, ctx), 'BAD_REQUEST')
    await fails(signUp({ name: 'x', email: 'a@example.test', password: 'password123' }, ctx), 'BAD_REQUEST')
  })

  it('an expired verification link does not work, and resending replaces the old link', async () => {
    const u = await mkUser({ verified: false })
    const first = new URL((await latestMail(u.email))!.link!).searchParams.get('token')!
    await sendVerification(u.user)
    expect(await verifyEmail(first)).toBe(false)
    const second = new URL((await latestMail(u.email))!.link!).searchParams.get('token')!
    await query(`UPDATE email_tokens SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day' WHERE user_id = $1`, [u.user.id])
    expect(await verifyEmail(second)).toBe(false)
  })
})

describe('log in', () => {
  it('gives the same message for a wrong password and an unknown email, and locks after five failures', async () => {
    const u = await mkUser()
    resetLimits()
    await fails(logIn('nobody@example.test', 'whatever-password', ctx), 'UNAUTHENTICATED')
    for (let i = 0; i < 5; i++) { resetLimits(); await fails(logIn(u.email, 'wrong-password-x', ctx), 'UNAUTHENTICATED') }
    resetLimits()
    await fails(logIn(u.email, PASSWORD, ctx), 'RATE_LIMITED') // locked, even with the right password
  })

  it('the return path is relative and same-origin only', () => {
    expect(safeNext('/app/alerts/alt_x?tab=1')).toBe('/app/alerts/alt_x?tab=1')
    for (const bad of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '/a\r\nSet-Cookie: x=1', null, undefined, '']) expect(safeNext(bad as string, '/fallback')).toBe('/fallback')
  })

  it('sessions are stored hashed and a revoked session stops working', async () => {
    const u = await mkUser()
    resetLimits()
    const r = await logIn(u.email, PASSWORD, ctx)
    if (r.kind !== 'ok') throw new Error('expected ok')
    const row = await one<{ token_hash: string }>('SELECT token_hash FROM sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1', [u.user.id])
    expect(row!.token_hash).not.toBe(r.token)
    expect(row!.token_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(await resolveSession(r.token)).not.toBeNull()
    await query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1', [u.user.id])
    expect(await resolveSession(r.token)).toBeNull()
  })
})

describe('two-factor', () => {
  it('TOTP setup, a pending session until the code, recovery codes that work once, and disabling', async () => {
    const u = await mkUser()
    const { secret } = await beginTotpSetup(u.user)
    await fails(confirmTotpSetup(u.user, '000000'), 'BAD_REQUEST')
    const codes = await confirmTotpSetup(u.user, codeNow(secret, u.email))
    expect(codes).toHaveLength(10)
    const stored = (await one<UserRow>('SELECT * FROM users WHERE id = $1', [u.user.id]))!
    expect(stored.totp_secret_enc).not.toContain(secret) // encrypted at rest
    expect(decrypt(stored.totp_secret_enc!)).toBe(secret)

    resetLimits()
    const r = await logIn(u.email, PASSWORD, ctx)
    expect(r.kind).toBe('mfa')
    if (r.kind !== 'mfa') return
    const pending = (await resolveSession(r.token))!
    expect(pending.mfaPending).toBe(true)
    expect(await completeMfa(pending.id, stored, '123456')).toBe(false)
    expect(await completeMfa(pending.id, stored, codeNow(secret, u.email))).toBe(true)
    expect((await resolveSession(r.token))!.mfaPending).toBe(false)

    // a recovery code signs in once
    resetLimits()
    const r2 = await logIn(u.email, PASSWORD, ctx)
    if (r2.kind !== 'mfa') throw new Error('expected mfa')
    const p2 = (await resolveSession(r2.token))!
    expect(await completeMfa(p2.id, stored, codes[0]!)).toBe(true)
    resetLimits()
    const r3 = await logIn(u.email, PASSWORD, ctx)
    if (r3.kind !== 'mfa') throw new Error('expected mfa')
    expect(await completeMfa((await resolveSession(r3.token))!.id, stored, codes[0]!)).toBe(false)

    await fails(disableTotp(stored, 'wrong-password-x'), 'UNAUTHENTICATED')
    await disableTotp(stored, PASSWORD)
    resetLimits()
    expect((await logIn(u.email, PASSWORD, ctx)).kind).toBe('ok')
  })

  it('an emailed six-digit code works once, and needs a verified email', async () => {
    const unverified = await mkUser({ verified: false })
    await fails(setEmailOtp(unverified.user, true, PASSWORD), 'EMAIL_UNVERIFIED')
    const u = await mkUser()
    await setEmailOtp(u.user, true, PASSWORD)
    const user = (await one<UserRow>('SELECT * FROM users WHERE id = $1', [u.user.id]))!
    resetLimits()
    const r = await logIn(u.email, PASSWORD, ctx)
    if (r.kind !== 'mfa') throw new Error('expected mfa')
    const s = (await resolveSession(r.token))!
    await sendEmailOtp(user)
    const code = /(\d{6})/.exec((await latestMail(u.email))!.body)![1]!
    expect(await completeMfa(s.id, user, code)).toBe(true)
    expect(await completeMfa(s.id, user, code)).toBe(false)
  })
})

describe('password recovery', () => {
  it('a reset link works once, expires in 30 minutes, and signs the user out everywhere', async () => {
    const u = await mkUser()
    resetLimits()
    const r = await logIn(u.email, PASSWORD, ctx)
    if (r.kind !== 'ok') throw new Error('expected ok')
    await requestPasswordReset(u.email, ctx)
    const link = (await latestMail(u.email))!.link!
    const token = new URL(link).searchParams.get('token')!
    const ttl = await one<{ m: number }>(`SELECT EXTRACT(EPOCH FROM (expires_at - created_at))/60 AS m FROM email_tokens WHERE user_id = $1 AND purpose = 'reset'`, [u.user.id])
    expect(Math.round(ttl!.m)).toBe(30)
    await resetPassword(token, 'a brand new passphrase 77', ctx)
    expect(await resolveSession(r.token)).toBeNull()
    await fails(resetPassword(token, 'another passphrase 88', ctx), 'BAD_REQUEST')
    resetLimits()
    await fails(logIn(u.email, PASSWORD, ctx), 'UNAUTHENTICATED')
    expect((await logIn(u.email, 'a brand new passphrase 77', ctx)).kind).toBe('ok')
  })

  it('an expired reset link is refused and an unknown email gets no mail', async () => {
    const u = await mkUser()
    resetLimits()
    await requestPasswordReset(u.email, ctx)
    const token = new URL((await latestMail(u.email))!.link!).searchParams.get('token')!
    await query(`UPDATE email_tokens SET created_at = now() - interval '2 hours', expires_at = now() - interval '90 minutes' WHERE user_id = $1 AND purpose = 'reset'`, [u.user.id])
    await fails(resetPassword(token, 'a brand new passphrase 77', ctx), 'BAD_REQUEST')
    await requestPasswordReset('ghost@example.test', ctx)
    expect(await latestMail('ghost@example.test')).toBeUndefined()
  })
})

describe('sign in with Google or GitHub (code with PKCE, simulated)', () => {
  const start = () => { const verifier = randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, ''); return { verifier, state: 'st' + randomUUID().replace(/-/g, ''), challenge: pkceChallenge(verifier) } }

  it('S256 challenge matches RFC 7636 appendix B', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  })

  it('the code is bound to the verifier and the state, and is spent once', async () => {
    const a = start()
    const email = `o-${randomUUID().slice(0, 8)}@example.test`
    const code = await issueOAuthCode('github', a.state, a.challenge, email, 'Octo')
    await fails(redeemOAuthCode('github', code, a.state, 'x'.repeat(43)), 'BAD_REQUEST') // wrong verifier burns the code
    await fails(redeemOAuthCode('github', code, a.state, a.verifier), 'BAD_REQUEST')
    const code2 = await issueOAuthCode('github', a.state, a.challenge, email, 'Octo')
    await fails(redeemOAuthCode('github', code2, 'other-state-other-state-1', a.verifier), 'BAD_REQUEST')
    const code3 = await issueOAuthCode('github', a.state, a.challenge, email, 'Octo')
    await fails(redeemOAuthCode('google', code3, a.state, a.verifier), 'BAD_REQUEST')
    const code4 = await issueOAuthCode('github', a.state, a.challenge, email, 'Octo')
    expect(await redeemOAuthCode('github', code4, a.state, a.verifier)).toEqual({ email, name: 'Octo' })
    await fails(redeemOAuthCode('github', code4, a.state, a.verifier), 'BAD_REQUEST')
  })

  it('creates a verified account with a workspace, signs in again, and links an existing account by email', async () => {
    const email = `o-${randomUUID().slice(0, 8)}@example.test`
    const first = await oauthSignIn('google', email, 'Gail', ctx)
    if (first.kind !== 'ok') throw new Error('expected ok')
    expect(first.created).toBe(true)
    expect(first.user.email_verified_at).not.toBeNull()
    expect(await one('SELECT 1 AS x FROM memberships WHERE user_id = $1 AND role = $2', [first.user.id, 'owner'])).toBeTruthy()
    const again = await oauthSignIn('google', email, 'Gail', ctx)
    if (again.kind !== 'ok') throw new Error('expected ok')
    expect(again.created).toBe(false)
    expect(again.user.id).toBe(first.user.id)
    resetLimits()
    await fails(logIn(email, 'any password at all 12', ctx), 'UNAUTHENTICATED') // no usable password

    const local = await mkUser({ verified: false })
    const linked = await oauthSignIn('github', local.email, 'Local', ctx)
    if (linked.kind !== 'ok') throw new Error('expected ok')
    expect(linked.user.id).toBe(local.user.id)
    expect((await one<UserRow>('SELECT * FROM users WHERE id = $1', [local.user.id]))!.email_verified_at).not.toBeNull()
  })
})

describe('verified email gates', () => {
  it('API keys and webhooks need a verified email, and keys need the password again', async () => {
    const u = await mkUser({ verified: false })
    await fails(createApiKey(u.user, u.ws.id, 'k', ['risk:read'], PASSWORD), 'EMAIL_UNVERIFIED')
    await fails(createWebhook(u.owner, { url: 'https://hooks.example.com/x', events: ['alert.opened'] }), 'EMAIL_UNVERIFIED')
    const v = await mkUser()
    await fails(createApiKey(v.user, v.ws.id, 'k', ['risk:read'], 'wrong-password-x'), 'UNAUTHENTICATED')
    const k = await createApiKey(v.user, v.ws.id, 'k', ['risk:read'], PASSWORD)
    expect(k.key).toMatch(/^snk_[0-9a-f]{8}_/)
    const stored = await one<{ key_hash: string }>('SELECT key_hash FROM api_keys WHERE id = $1', [k.row.id])
    expect(k.key).not.toContain(stored!.key_hash)
    expect(stored!.key_hash).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('account lifecycle', () => {
  it('deactivation needs the password, signs out everywhere, stops keys and pauses notifications, and logging in offers reactivation', async () => {
    const u = await mkStack()
    const key = await mkKey(u)
    expect(await authenticateKey(`Bearer ${key}`)).not.toBeNull()
    resetLimits()
    const r = await logIn(u.email, PASSWORD, ctx)
    if (r.kind !== 'ok') throw new Error('expected ok')
    await fails(deactivateAccount(u.user, 'wrong-password-x'), 'UNAUTHENTICATED')
    await deactivateAccount(u.user, PASSWORD, ctx)
    expect(await resolveSession(r.token)).toBeNull()
    expect(await authenticateKey(`Bearer ${key}`)).toBeNull()
    resetLimits()
    expect((await logIn(u.email, PASSWORD, ctx)).kind).toBe('reactivate')

    // alerts raised while deactivated send nothing
    await breachScenario(u)
    await dispatchOutbox()
    expect(await one('SELECT 1 AS x FROM notifications WHERE user_id = $1 AND kind = $2', [u.user.id, 'breach'])).toBeUndefined()

    resetLimits()
    expect((await logIn(u.email, PASSWORD, ctx, { reactivate: true })).kind).toBe('ok')
    expect(await authenticateKey(`Bearer ${key}`)).not.toBeNull()
  })

  it('data is kept for 90 days and purged after', async () => {
    const u = await mkStack()
    await deactivateAccount(u.user, PASSWORD, ctx)
    const day = 86_400_000
    expect((await lifecycleSweep(new Date(Date.now() + 89 * day))).purgedDeactivated).toBe(0)
    expect(await one('SELECT 1 AS x FROM portfolios WHERE id = $1', [u.pf.id])).toBeTruthy()
    expect((await lifecycleSweep(new Date(Date.now() + 91 * day))).purgedDeactivated).toBeGreaterThanOrEqual(1)
    expect(await one('SELECT 1 AS x FROM portfolios WHERE id = $1', [u.pf.id])).toBeUndefined()
  })

  it('deletion needs the password and removes portfolios, snapshots, limits and keys for good', async () => {
    const u = await mkStack()
    await breachScenario(u)
    await mkKey(u)
    await fails(deleteAccount(u.user, 'wrong-password-x'), 'UNAUTHENTICATED')
    await deleteAccount(u.user, PASSWORD, ctx)
    for (const sql of ['SELECT 1 AS x FROM users WHERE id = $1']) expect(await one(sql, [u.user.id])).toBeUndefined()
    for (const t of ['portfolios', 'snapshots', 'limits', 'api_keys', 'alerts']) expect(await one(`SELECT 1 AS x FROM ${t} WHERE workspace_id = $1`, [u.ws.id]), t).toBeUndefined()
  })
})

describe('roles, tenants and re-authentication', () => {
  it('tenant isolation: another workspace never sees a portfolio, its alerts or its export, and gets the same 404 as for a missing id', async () => {
    const a = await mkStack()
    await breachScenario(a)
    const b = await mkStack({ name: 'Other' })
    await fails(loadPortfolio(b.owner, a.pf.id), 'NOT_FOUND')
    await fails(loadPortfolio(b.owner, 'pf_00000000000000000000000000'), 'NOT_FOUND')
    expect((await listPortfolios(b.owner)).map((p) => p.id)).toEqual([b.pf.id])
    expect((await listAlerts(b.owner)).items).toHaveLength(0)
    expect((await listAlerts(a.owner)).items.length).toBeGreaterThan(0)
    await fails(exportMetricsCsv(b.owner, a.pf.id))
    const bKey = await mkKey(b)
    const kp = await authenticateKey(`Bearer ${bKey}`)
    expect(kp!.workspaceId).toBe(b.ws.id)
  })

  it('viewers are read-only; analysts edit limits; locked limits are for admins', async () => {
    const o = await mkStack()
    const viewer = await addMember(o.owner, 'viewer')
    const analyst = await addMember(o.owner, 'analyst')
    const admin = await addMember(o.owner, 'admin')
    await loadPortfolio(viewer.principal, o.pf.id) // can look
    await fails(createLimit(viewer.principal, o.pf.id, { metric: 'max_position_weight', operator: '<=', threshold: 0.2 }), 'FORBIDDEN')
    const lim = await createLimit(analyst.principal, o.pf.id, { metric: 'max_position_weight', operator: '<=', threshold: 0.2 })
    const locked = await createLimit(admin.principal, o.pf.id, { metric: 'top5', operator: '<=', threshold: 0.8, locked: true })
    await fails(updateLimit(analyst.principal, locked.id, { threshold: 0.9 }), 'FORBIDDEN')
    expect(Number((await updateLimit(admin.principal, locked.id, { threshold: 0.9 })).threshold)).toBe(0.9)
    expect(Number(lim.threshold)).toBe(0.2)
  })

  it('deleting a portfolio needs it archived, an admin and the password again', async () => {
    const o = await mkStack()
    const analyst = await addMember(o.owner, 'analyst')
    await fails(deletePortfolio(o.owner, o.pf.id, PASSWORD), 'CONFLICT') // not archived
    await setArchived(o.owner, o.pf.id, true)
    await fails(deletePortfolio(analyst.principal, o.pf.id, PASSWORD), 'FORBIDDEN')
    await fails(deletePortfolio(o.owner, o.pf.id, 'wrong-password-x'), 'UNAUTHENTICATED')
    await deletePortfolio(o.owner, o.pf.id, PASSWORD)
    expect(await one('SELECT 1 AS x FROM portfolios WHERE id = $1', [o.pf.id])).toBeUndefined()
  })

  it('the Free plan stops at 2 portfolios', async () => {
    const o = await mkUser()
    await createPortfolio(o.owner, { name: 'One' })
    await createPortfolio(o.owner, { name: 'Two' })
    await fails(createPortfolio(o.owner, { name: 'Three' }), 'QUOTA_EXCEEDED')
  })
})

describe('webhooks', () => {
  it('block private, loopback, link-local and internal targets by default, and accept public https hosts', () => {
    for (const bad of [
      'http://hooks.example.com/x', 'https://localhost/x', 'https://localhost./x', 'https://127.0.0.1/x', 'https://127.1/x', 'https://2130706433/x', 'https://0x7f.0.0.1/x',
      'https://10.1.2.3/x', 'https://172.16.0.1/x', 'https://192.168.1.1/x', 'https://169.254.169.254/latest/meta-data', 'https://[::1]/x', 'https://[fe80::1]/x',
      'https://[::ffff:127.0.0.1]/x', 'https://db.internal/x', 'https://printer.local/x', 'https://user:pw@hooks.example.com/x', 'https://intranet/x', 'https://0.0.0.0/x',
    ]) expect(() => assertSafeWebhookUrl(bad), bad).toThrow(AppError)
    expect(assertSafeWebhookUrl('https://hooks.example.com/sentinel').hostname).toBe('hooks.example.com')
    expect(assertSafeWebhookUrl('https://8.8.8.8/x').hostname).toBe('8.8.8.8')
  })

  it('signs the body, retries on the 1m/5m/30m/2h/12h schedule and then dead-letters', async () => {
    const u = await mkUser()
    const { webhook, secret } = await createWebhook(u.owner, { url: 'https://fail.example.com/hook', events: ['alert.opened'] })
    expect(secret).toMatch(/^whsec_/)
    expect(sign('s', 1700000000, '{"a":1}')).toMatch(/^[0-9a-f]{64}$/)
    await sendTestEvent(u.owner, webhook.id)
    let now = new Date()
    const status = async () => (await one<{ status: string; attempts: number; next_attempt_at: Date }>('SELECT status, attempts, next_attempt_at FROM webhook_deliveries WHERE webhook_id = $1', [webhook.id]))!
    expect((await status()).attempts).toBe(1) // sendTestEvent already tried once (host answers 500)
    for (let i = 0; i < RETRY_SCHEDULE_MS.length; i++) {
      const s = await status()
      expect(s.status).toBe('pending')
      expect(Math.abs(s.next_attempt_at.getTime() - (now.getTime() + RETRY_SCHEDULE_MS[i]!))).toBeLessThan(120_000)
      now = new Date(s.next_attempt_at.getTime() + 1000)
      await deliverDue(100, now)
    }
    expect((await status()).status).toBe('dead')
  })
})

describe('client address', () => {
  it('ignores X-Forwarded-For unless a trusted proxy count is set, and reads from the right', () => {
    expect(clientIp('6.6.6.6', 0)).toBe('unknown')
    expect(clientIp('6.6.6.6, 9.9.9.9', 1)).toBe('9.9.9.9')
  })
})
