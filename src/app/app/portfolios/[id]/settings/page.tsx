import { ActionForm, Check, Field, Input } from '@/components/ui/form'
import { Badge, Panel } from '@/components/ui/bits'
import { listAccess } from '@/server/portfolios'
import { can } from '@/server/principal'
import { portfolioCtx } from '../../_data'
import { accessAction, archiveAction, deletePortfolioAction, portfolioSettingsAction } from '../../actions'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Portfolio settings' }

export default async function PortfolioSettings({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const c = await portfolioCtx(id)
  const admin = can(c.p, 'manage')
  const access = admin ? await listAccess(c.p, id) : []
  return (
    <div className="max-w-3xl space-y-6">
      <Panel title="Settings">
        {c.canEdit ? (
          <ActionForm action={portfolioSettingsAction} submit="Save settings" keep>
            <input type="hidden" name="portfolio" value={id} />
            <Field label="Name" htmlFor="ps-name"><Input id="ps-name" name="name" defaultValue={c.pf.name} required maxLength={80} /></Field>
            <Field label="Stale price limit (days)" htmlFor="ps-stale" hint="A missing price uses the last known one for this many days, flagged stale. After that the position is left out."><Input id="ps-stale" name="stale_days" type="number" min={0} max={30} defaultValue={c.pf.stale_limit_days} className="max-w-32" /></Field>
            <Check name="allow_short" label="Allow short positions" defaultChecked={c.pf.allow_short} />
            <Check name="allow_negative" label="Allow negative cash (simulates margin)" defaultChecked={c.pf.cash_policy === 'allow_negative'} />
            {admin && <Check name="restricted" label="Restricted: only owners, admins and people granted access can see it" defaultChecked={c.pf.restricted} />}
          </ActionForm>
        ) : <p className="text-sm text-muted">You can read this portfolio but not change it. Reporting currency: {c.pf.base_currency}.</p>}
        <p className="mt-4 text-xs text-muted">Reporting currency: {c.pf.base_currency} (fixed when the portfolio is created, so history stays comparable).</p>
      </Panel>
      {admin && (
        <Panel title="Who can see this portfolio">
          <p className="mb-3 text-sm text-ink-2">{c.pf.restricted ? 'Restricted. Owners and admins always have access; everyone else needs a grant.' : 'Not restricted: every member of the workspace can see it, editing by role. Turn restriction on above to grant access person by person.'}</p>
          <ul className="divide-y divide-line text-sm">
            {access.filter((a) => a.role !== 'owner' && a.role !== 'admin').map((a) => (
              <li key={a.user_id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span>{a.name} <span className="text-muted">({a.role})</span> {a.level ? <Badge tone="accent">{a.level}</Badge> : <Badge>no grant</Badge>}</span>
                <form action={accessAction} className="flex items-center gap-2">
                  <input type="hidden" name="portfolio" value={id} /><input type="hidden" name="user" value={a.user_id} />
                  <label className="sr-only" htmlFor={`lv-${a.user_id}`}>Access for {a.name}</label>
                  <select id={`lv-${a.user_id}`} name="level" defaultValue={a.level ?? 'none'} className="h-8 rounded border border-line-strong bg-surface px-2 text-sm"><option value="none">no access</option><option value="view">view</option><option value="edit">edit</option></select>
                  <button className="text-sm text-accent hover:underline">Save</button>
                </form>
              </li>
            ))}
            {access.filter((a) => a.role !== 'owner' && a.role !== 'admin').length === 0 && <li className="py-2 text-muted">Only owners and admins are members so far.</li>}
          </ul>
        </Panel>
      )}
      <Panel title="Export">
        <form method="post" action="/app/export" className="max-w-sm space-y-3">
          <input type="hidden" name="portfolio" value={id} />
          <p className="text-sm text-ink-2">Download every stored metric of this portfolio as CSV. Asks for your password again.</p>
          <Field label="Password" htmlFor="ex-pw"><Input id="ex-pw" name="password" type="password" autoComplete="current-password" required /></Field>
          <button className="inline-flex h-10 items-center rounded-md border border-line-strong bg-surface px-4 text-sm font-medium hover:bg-surface-2">Export metrics (CSV)</button>
        </form>
      </Panel>
      {(c.canEdit || (c.pf.archived_at && can(c.p, 'edit'))) && (
        <Panel title={c.pf.archived_at ? 'Archived portfolio' : 'Archive'}>
          <form action={archiveAction} className="mb-4">
            <input type="hidden" name="portfolio" value={id} /><input type="hidden" name="archive" value={c.pf.archived_at ? '0' : '1'} />
            <p className="mb-3 text-sm text-ink-2">{c.pf.archived_at ? 'Restore it to see it in lists and have its limits evaluated again.' : 'Hides the portfolio and stops its limits from being evaluated. Nothing is deleted and you can restore it.'}</p>
            <button className="inline-flex h-10 items-center rounded-md border border-line-strong bg-surface px-4 text-sm font-medium hover:bg-surface-2">{c.pf.archived_at ? 'Restore portfolio' : 'Archive portfolio'}</button>
          </form>
          {c.pf.archived_at && admin && (
            <ActionForm action={deletePortfolioAction} submit="Delete permanently" variant="danger" className="border-t border-line pt-4">
              <input type="hidden" name="portfolio" value={id} />
              <p className="text-sm text-ink-2">Deletes the portfolio, its snapshots, metrics, limits and alerts for good. Needs your password again.</p>
              <Field label="Password" htmlFor="dp-pw"><Input id="dp-pw" name="password" type="password" autoComplete="current-password" required className="max-w-xs" /></Field>
            </ActionForm>
          )}
        </Panel>
      )}
    </div>
  )
}
