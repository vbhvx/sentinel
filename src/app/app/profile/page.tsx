import { Badge, PageHead, Panel, Table, Td, Th, fmtDate } from '@/components/ui/bits'
import { ActionForm, Field, Input, Select } from '@/components/ui/form'
import { query } from '@/server/db'
import { listOauthAccounts } from '@/server/identity'
import { requireViewer } from '@/server/session'
import { saveProfileAction } from './actions'

export const metadata = { title: 'Profile' }

export default async function Profile() {
  const { user: u, workspaces } = await requireViewer()
  const linked = new Map((await listOauthAccounts(u.id)).map((o) => [o.provider, o.created_at]))
  const history = await query<{ id: number; action: string; target: string; created_at: Date; workspace: string | null }>(
    `SELECT a.id, a.action, a.target, a.created_at, w.name AS workspace FROM audit_log a LEFT JOIN workspaces w ON w.id = a.workspace_id
      WHERE a.actor_type = 'user' AND a.actor_id = $1 ORDER BY a.id DESC LIMIT 20`,
    [u.id],
  )
  return (
    <>
      <PageHead title="Profile" sub={`${u.email}${u.email_verified_at ? ', verified' : ', not verified'}`} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="About you">
          <ActionForm action={saveProfileAction} submit="Save" keep>
            <Field label="Name" htmlFor="pn"><Input id="pn" name="name" defaultValue={u.name} required /></Field>
            <Field label="Organisation" htmlFor="po"><Input id="po" name="org_name" defaultValue={u.org_name} /></Field>
            <Field label="Role" htmlFor="pr"><Input id="pr" name="role_title" defaultValue={u.role_title} maxLength={60} /></Field>
            <Field label="You are" htmlFor="pu"><Select id="pu" name="use_case" defaultValue={u.use_case || 'investor'}><option value="investor">Investor</option><option value="student">Student</option><option value="developer">Developer</option></Select></Field>
          </ActionForm>
        </Panel>
        <div className="space-y-6">
          <Panel title="Connected accounts">
            <ul className="space-y-2 text-sm">
              {(['google', 'github'] as const).map((p) => <li key={p} className="flex items-center justify-between"><span>{p === 'google' ? 'Google' : 'GitHub'}</span>{linked.has(p) ? <Badge tone="ok">connected {fmtDate(linked.get(p)!)}</Badge> : <Badge>not connected</Badge>}</li>)}
            </ul>
            <p className="mt-3 text-xs text-muted">Connected accounts are linked the first time you sign in with a provider using the same email. The provider screens in this build are simulated.</p>
          </Panel>
          <Panel title="Workspaces">
            <ul className="space-y-1 text-sm">{workspaces.map((w) => <li key={w.id} className="flex justify-between"><span>{w.name}</span><Badge>{w.role}</Badge></li>)}</ul>
          </Panel>
        </div>
      </div>
      <Panel title="Your recent activity" className="mt-6 [&>div]:p-0">
        {history.length === 0 ? <p className="p-4 text-sm text-muted">Nothing yet.</p> : (
          <Table caption="Activity history"><thead><tr><Th>When</Th><Th>Action</Th><Th>Target</Th><Th>Workspace</Th></tr></thead>
            <tbody>{history.map((h) => <tr key={h.id}><Td className="text-muted">{fmtDate(h.created_at, u.timezone)}</Td><Td mono>{h.action}</Td><Td mono className="max-w-48 truncate">{h.target}</Td><Td>{h.workspace ?? 'account'}</Td></tr>)}</tbody>
          </Table>
        )}
      </Panel>
    </>
  )
}
