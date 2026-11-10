import Link from 'next/link'
import { Badge, Panel } from '@/components/ui/bits'
import { ActionForm, Field, Input } from '@/components/ui/form'
import { requireViewer } from '@/server/session'
import { atLeast } from '@/lib/plans'
import { configureWorkspaceAction, createWorkspaceAction, deleteWorkspaceAction } from '../actions'

export const metadata = { title: 'Workspaces' }
export const dynamic = 'force-dynamic'

export default async function Workspaces() {
  const v = await requireViewer()
  return (
    <div className="max-w-3xl space-y-6">
      <Panel title="Your workspaces">
        <ul className="divide-y divide-line">
          {v.workspaces.map((w) => (
            <li key={w.id} className="py-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium"><Link href="/app" className="hover:underline">{w.name}</Link> <span className="num ml-2 text-xs text-muted">{w.slug}</span></span>
                <span className="flex gap-2"><Badge>{w.role}</Badge><Badge tone="accent">{w.plan}</Badge></span>
              </div>
              {atLeast(w.role, 'admin') && (
                <ActionForm action={configureWorkspaceAction} submit="Save" variant="secondary" keep className="grid items-end gap-3 space-y-0 sm:grid-cols-[1fr_1fr_auto]">
                  <input type="hidden" name="id" value={w.id} />
                  <Field label="Name" htmlFor={`wn-${w.id}`}><Input id={`wn-${w.id}`} name="name" defaultValue={w.name} required /></Field>
                  <Field label="Address" htmlFor={`ws-${w.id}`}><Input id={`ws-${w.id}`} name="slug" defaultValue={w.slug} required pattern="[a-z0-9][a-z0-9\-]{1,38}[a-z0-9]" /></Field>
                </ActionForm>
              )}
              {w.role === 'owner' && v.workspaces.length > 1 && (
                <details className="mt-3"><summary className="cursor-pointer text-sm text-crit">Delete this workspace</summary>
                  <ActionForm action={deleteWorkspaceAction} submit="Delete workspace" variant="danger" className="mt-3 max-w-sm">
                    <p className="text-sm text-ink-2">Removes its portfolios, snapshots, limits, alerts, keys and history for good.</p>
                    <input type="hidden" name="id" value={w.id} />
                    <Field label="Password" htmlFor={`dw-${w.id}`}><Input id={`dw-${w.id}`} name="password" type="password" autoComplete="current-password" required /></Field>
                  </ActionForm>
                </details>
              )}
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title="New workspace">
        <ActionForm action={createWorkspaceAction} submit="Create workspace" className="max-w-sm">
          <Field label="Name" htmlFor="nw"><Input id="nw" name="name" required maxLength={60} /></Field>
        </ActionForm>
      </Panel>
    </div>
  )
}
