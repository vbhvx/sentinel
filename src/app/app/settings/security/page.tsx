import { ActionForm, Check, Field, Input } from '@/components/ui/form'
import { Badge, Panel, Table, Td, Th, fmtDate } from '@/components/ui/bits'
import { listApiKeys } from '@/server/apikeys'
import { listSessions, recoveryCodesLeft } from '@/server/identity'
import { userPrincipal } from '@/server/principal'
import { requireViewer } from '@/server/session'
import { listWebhooks } from '@/server/webhooks'
import { WEBHOOK_EVENTS } from '@/server/events'
import { atLeast } from '@/lib/plans'
import {
  beginTotpAction,
  changePasswordAction,
  confirmTotpAction,
  createKeyAction,
  createWebhookAction,
  deleteWebhookAction,
  disableTotpAction,
  emailOtpAction,
  regenCodesAction,
  revokeKeyAction,
  revokeOthersAction,
  revokeSessionAction,
  testWebhookAction,
  toggleWebhookAction,
} from './actions'

export const metadata = { title: 'Security' }

export default async function Security() {
  const v = await requireViewer()
  const u = v.user
  const p = userPrincipal(u, v.ws.id, v.ws.role)
  const [sessions, keys, left, hooks] = await Promise.all([
    listSessions(u.id),
    listApiKeys(v.ws.id),
    u.totp_enabled ? recoveryCodesLeft(u.id) : Promise.resolve(0),
    listWebhooks(p),
  ])
  const admin = atLeast(v.ws.role, 'admin')
  return (
    <div className="max-w-3xl space-y-6">
      <Panel title="Two-factor authentication" action={<Badge tone={u.totp_enabled ? 'ok' : 'neutral'}>{u.totp_enabled ? 'on' : 'off'}</Badge>}>
        {u.totp_enabled ? (
          <div className="space-y-5">
            <p className="text-sm text-ink-2">An authenticator code is asked for after your password. {left} of 10 recovery codes are unused.</p>
            <ActionForm action={regenCodesAction} submit="Make new recovery codes" variant="secondary" keep>
              <Field label="Password" htmlFor="rc-pw"><Input id="rc-pw" name="password" type="password" autoComplete="current-password" required /></Field>
            </ActionForm>
            <ActionForm action={disableTotpAction} submit="Turn two-factor off" variant="danger" keep>
              <Field label="Password" htmlFor="off-pw"><Input id="off-pw" name="password" type="password" autoComplete="current-password" required /></Field>
            </ActionForm>
          </div>
        ) : (
          <div className="space-y-5">
            <p className="text-sm text-ink-2">Use any time-based authenticator app (RFC 6238). Step 1 makes a key; step 2 proves your app has it and gives you 10 single-use recovery codes.</p>
            <ActionForm action={beginTotpAction} submit="1. Make a key" variant="secondary" keep />
            <ActionForm action={confirmTotpAction} submit="2. Turn on two-factor" keep>
              <Field label="Code from your app" htmlFor="totp-code"><Input id="totp-code" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required className="num max-w-40" /></Field>
            </ActionForm>
          </div>
        )}
      </Panel>

      <Panel title="Emailed sign-in code" action={<Badge tone={u.email_otp_enabled ? 'ok' : 'neutral'}>{u.email_otp_enabled ? 'on' : 'off'}</Badge>}>
        <p className="mb-3 text-sm text-ink-2">A 6-digit code sent to your email is accepted as the second step, expires in 10 minutes and allows 5 attempts. Needs a verified email.</p>
        <ActionForm action={emailOtpAction} submit={u.email_otp_enabled ? 'Turn off' : 'Turn on'} variant="secondary" keep>
          <input type="hidden" name="enable" value={u.email_otp_enabled ? '0' : '1'} />
          <Field label="Password" htmlFor="eo-pw"><Input id="eo-pw" name="password" type="password" autoComplete="current-password" required /></Field>
        </ActionForm>
      </Panel>

      <Panel title="Change password">
        <ActionForm action={changePasswordAction} submit="Change password">
          <Field label="Current password" htmlFor="cp-cur"><Input id="cp-cur" name="current" type="password" autoComplete="current-password" required /></Field>
          <Field label="New password" htmlFor="cp-new" hint="At least 8 characters."><Input id="cp-new" name="next" type="password" autoComplete="new-password" required minLength={8} /></Field>
          <Field label="Repeat the new password" htmlFor="cp-conf"><Input id="cp-conf" name="confirm" type="password" autoComplete="new-password" required minLength={8} /></Field>
        </ActionForm>
      </Panel>

      <Panel title="Sessions" action={sessions.length > 1 ? <form action={revokeOthersAction}><button className="text-sm text-crit hover:underline">Sign out all other sessions</button></form> : undefined} className="[&>div]:p-0">
        <Table caption="Active sessions">
          <thead><tr><Th>Device</Th><Th>Address</Th><Th>Last active</Th><Th><span className="sr-only">Actions</span></Th></tr></thead>
          <tbody>
            {sessions.map((s) => (
              <tr key={s.id}>
                <Td className="max-w-64 truncate">{(s.user_agent || 'Unknown').slice(0, 60)}{s.id === v.sessionId && <span className="ml-2"><Badge tone="accent">this session</Badge></span>}</Td>
                <Td mono className="text-muted">{s.ip || '-'}</Td>
                <Td className="text-muted">{fmtDate(s.last_seen_at, u.timezone)}</Td>
                <Td right>{s.id !== v.sessionId && <form action={revokeSessionAction}><input type="hidden" name="id" value={s.id} /><button className="text-sm text-crit hover:underline">Revoke</button></form>}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Panel>

      <Panel title="API keys" id="api-keys">
        <p className="mb-4 text-sm text-ink-2">Workspace keys for <b>{v.ws.name}</b>, sent as <code className="num">Authorization: Bearer snk_...</code>. Creating one needs a verified email, the admin role and your password. Up to 10 active keys per workspace.</p>
        {!admin ? <p className="text-sm text-muted">Admins and the owner manage API keys. Your role is {v.ws.role}.</p> : (
          <>
            {!u.email_verified_at && <p className="mb-3 rounded border border-line bg-warn-soft p-2.5 text-sm text-warn">Verify your email before creating a key.</p>}
            <ActionForm action={createKeyAction} submit="Create key" keep>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Key name" htmlFor="k-name"><Input id="k-name" name="name" required maxLength={60} placeholder="daily-snapshots" /></Field>
                <Field label="Expires in (days)" htmlFor="k-exp" hint="Optional (1 to 365)."><Input id="k-exp" name="expires" type="number" min={1} max={365} /></Field>
              </div>
              <fieldset className="space-y-2"><legend className="mb-1 text-sm font-medium">Scopes</legend>
                <Check name="scope_snapshot:write" label="snapshot:write: push portfolio snapshots" defaultChecked />
                <Check name="scope_risk:read" label="risk:read: read portfolios, exposure, concentration and drawdown" defaultChecked />
                <Check name="scope_alert:read" label="alert:read: read alerts and subscribe to alert stream" />
              </fieldset>
              <Field label="Your password" htmlFor="k-pw" hint="Step-up confirmation."><Input id="k-pw" name="password" type="password" autoComplete="current-password" required className="max-w-xs" /></Field>
            </ActionForm>
            <div className="mt-6 overflow-hidden rounded border border-line">
              <Table caption="API keys">
                <thead><tr><Th>Name</Th><Th>Prefix</Th><Th>Scopes</Th><Th>Last used</Th><Th><span className="sr-only">Actions</span></Th></tr></thead>
                <tbody>
                  {keys.length === 0 && <tr><Td className="text-muted">No keys yet.</Td><Td /><Td /><Td /><Td /></tr>}
                  {keys.map((k) => (
                    <tr key={k.id} className={k.revoked_at ? 'opacity-60' : ''}>
                      <Td>{k.name}{k.revoked_at && <span className="ml-2"><Badge tone="crit">revoked</Badge></span>}</Td>
                      <Td mono>snk_{k.prefix}_...</Td>
                      <Td className="text-xs">{k.scopes.join(', ')}</Td>
                      <Td className="text-muted">{k.last_used_at ? fmtDate(k.last_used_at, u.timezone) : 'never'}</Td>
                      <Td right>{!k.revoked_at && (
                        <details className="relative inline-block text-left"><summary className="cursor-pointer text-sm text-crit">Revoke</summary>
                          <div className="absolute right-0 z-10 mt-1 w-64 rounded border border-line-strong bg-surface p-3 shadow-lg">
                            <ActionForm action={revokeKeyAction} submit="Revoke key" variant="danger" keep>
                              <input type="hidden" name="id" value={k.id} />
                              <Field label="Confirm with your password" htmlFor={`rk-${k.id}`}><Input id={`rk-${k.id}`} name="password" type="password" autoComplete="current-password" required /></Field>
                            </ActionForm>
                          </div>
                        </details>
                      )}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          </>
        )}
      </Panel>

      <Panel title="Breach webhooks" id="webhooks">
        <p className="mb-4 text-sm text-ink-2">Signed HTTPS endpoints notified on breach lifecycle and compute events. Deliveries are simulated locally (no outbound network calls); hosts containing <code>fail</code> or <code>timeout</code> exercise the retry schedule.</p>
        {!admin ? <p className="text-sm text-muted">Admins and the owner manage webhooks. Your role is {v.ws.role}.</p> : (
          <>
            {!u.email_verified_at && <p className="mb-3 rounded border border-line bg-warn-soft p-2.5 text-sm text-warn">Verify your email before creating webhooks.</p>}
            <ActionForm action={createWebhookAction} submit="Create webhook" keep>
              <Field label="Endpoint URL" htmlFor="wh-url" hint="Must use https and a public host."><Input id="wh-url" name="url" type="url" required placeholder="https://example.com/webhooks/sentinel" /></Field>
              <fieldset className="space-y-2"><legend className="mb-1 text-sm font-medium">Events</legend>
                {WEBHOOK_EVENTS.map((ev) => <Check key={ev} name={`ev_${ev}`} label={ev} defaultChecked={ev !== 'risk.computed'} />)}
              </fieldset>
            </ActionForm>
            <div className="mt-6 overflow-hidden rounded border border-line">
              <Table caption="Webhooks">
                <thead><tr><Th>URL</Th><Th>Events</Th><Th>Status</Th><Th right>Delivered</Th><Th right>Actions</Th></tr></thead>
                <tbody>
                  {hooks.length === 0 && <tr><Td className="text-muted">No webhooks yet.</Td><Td /><Td /><Td /><Td /></tr>}
                  {hooks.map((h) => (
                    <tr key={h.id}>
                      <Td className="max-w-56 truncate" mono>{h.url}</Td>
                      <Td className="text-xs">{h.events.join(', ')}</Td>
                      <Td><Badge tone={h.enabled ? 'ok' : 'neutral'}>{h.enabled ? 'enabled' : 'paused'}</Badge></Td>
                      <Td right mono>{h.delivered}{h.pending ? ` (+${h.pending} pending)` : ''}{h.dead ? ` (${h.dead} dead)` : ''}</Td>
                      <Td right>
                        <div className="inline-flex items-center gap-3">
                          <form action={testWebhookAction}><input type="hidden" name="id" value={h.id} /><button className="text-xs text-accent hover:underline">Test</button></form>
                          <form action={toggleWebhookAction}><input type="hidden" name="id" value={h.id} /><input type="hidden" name="enable" value={h.enabled ? '0' : '1'} /><button className="text-xs text-ink-2 hover:underline">{h.enabled ? 'Pause' : 'Enable'}</button></form>
                          <form action={deleteWebhookAction}><input type="hidden" name="id" value={h.id} /><button className="text-xs text-crit hover:underline">Delete</button></form>
                        </div>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          </>
        )}
      </Panel>
    </div>
  )
}
