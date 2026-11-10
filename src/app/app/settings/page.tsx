import { ActionForm, Check, Field, Input, Select } from '@/components/ui/form'
import { Panel } from '@/components/ui/bits'
import { requireViewer } from '@/server/session'
import { deactivateAction, deleteAccountAction, saveAccountAction } from './actions'

export const metadata = { title: 'Account settings' }

const ZONES = ['UTC', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Asia/Kolkata', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney']

export default async function AccountSettings() {
  const { user: u } = await requireViewer()
  const zones = ZONES.includes(u.timezone) ? ZONES : [u.timezone, ...ZONES]
  return (
    <div className="max-w-2xl space-y-6">
      <Panel title="Personal">
        <ActionForm action={saveAccountAction} submit="Save changes" keep>
          <Field label="Name" htmlFor="name"><Input id="name" name="name" defaultValue={u.name} required /></Field>
          <Field label="Email" htmlFor="email" hint={u.email_verified_at ? 'Verified.' : 'Not verified yet. Use the banner at the top to resend the link.'}><Input id="email" value={u.email} readOnly disabled /></Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Language" htmlFor="locale" hint="Interface text is English in this build."><Select id="locale" name="locale" defaultValue={u.locale}><option value="en">English</option><option value="de">Deutsch</option><option value="fr">Fran&ccedil;ais</option><option value="es">Espa&ntilde;ol</option><option value="hi">Hindi</option></Select></Field>
            <Field label="Time zone" htmlFor="timezone"><Select id="timezone" name="timezone" defaultValue={u.timezone}>{zones.map((z) => <option key={z}>{z}</option>)}</Select></Field>
            <Field label="Theme" htmlFor="theme"><Select id="theme" name="theme" defaultValue={u.theme}><option value="system">Match my system</option><option value="light">Light</option><option value="dark">Dark</option></Select></Field>
          </div>
          <fieldset className="space-y-2"><legend className="mb-1 text-sm font-medium">Notifications</legend>
            <Check name="n_alerts" label="Limit breach alerts opened, escalated or resolved" defaultChecked={u.notif_prefs.breach !== false} />
            <Check name="n_data_quality" label="Stale prices or low coverage warnings" defaultChecked={u.notif_prefs.quality !== false} />
            <Check name="n_limits" label="Snapshot compute failures" defaultChecked={u.notif_prefs.snapshot !== false} />
            <Check name="n_invites" label="Workspace invitations" defaultChecked={u.notif_prefs.invites !== false} />
            <Check name="n_product" label="Product news" defaultChecked={!!u.notif_prefs.product} />
          </fieldset>
        </ActionForm>
      </Panel>
      <Panel title="Deactivate account">
        <p className="mb-4 text-sm text-ink-2">Signs you out everywhere, pauses alerts and notifications, and disables your API keys. Your data is kept for 90 days. Logging in again offers to reactivate.</p>
        <ActionForm action={deactivateAction} submit="Deactivate" variant="danger">
          <Field label="Password" htmlFor="deact-pw"><Input id="deact-pw" name="password" type="password" autoComplete="current-password" required /></Field>
        </ActionForm>
      </Panel>
      <Panel title="Delete account">
        <p className="mb-4 text-sm text-ink-2">Permanently removes your account, the workspaces you own, their portfolios, snapshots, limits and API keys. This cannot be undone. Export your metrics first if you want a copy.</p>
        <form method="post" action="/app/export" className="mb-6 flex flex-wrap items-end gap-3 rounded-md border border-line bg-surface-2 p-3">
          <Field label="Password for export" htmlFor="ex-all-pw"><Input id="ex-all-pw" name="password" type="password" autoComplete="current-password" required /></Field>
          <button className="inline-flex h-10 items-center rounded-md border border-line-strong bg-surface px-4 text-sm font-medium hover:bg-bg">Export all metrics (CSV)</button>
        </form>
        <ActionForm action={deleteAccountAction} submit="Delete my account" variant="danger">
          <Field label="Password" htmlFor="del-pw"><Input id="del-pw" name="password" type="password" autoComplete="current-password" required /></Field>
          <Field label='Type "delete" to confirm' htmlFor="del-confirm"><Input id="del-confirm" name="confirm" autoComplete="off" required /></Field>
        </ActionForm>
      </Panel>
    </div>
  )
}
