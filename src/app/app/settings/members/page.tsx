import { ActionForm, Field, Input, Select } from '@/components/ui/form'
import { Badge, Panel, Table, Td, Th, fmtDate } from '@/components/ui/bits'
import { requireViewer } from '@/server/session'
import { listInvitations, listMembers } from '@/server/workspaces'
import { atLeast } from '@/lib/plans'
import { inviteAction, removeMemberAction, revokeInviteAction, roleAction } from '../actions'

export const metadata = { title: 'Members' }

export default async function Members() {
  const v = await requireViewer()
  const [members, invites] = await Promise.all([listMembers(v.ws.id), listInvitations(v.ws.id)])
  const admin = atLeast(v.ws.role, 'admin')
  return (
    <div className="space-y-6">
      <Panel title={`Members of ${v.ws.name}`} className="[&>div]:p-0">
        <Table caption="Members">
          <thead><tr><Th>Name</Th><Th>Email</Th><Th>Role</Th><Th>Joined</Th><Th><span className="sr-only">Actions</span></Th></tr></thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.user_id}>
                <Td>{m.name}{m.user_id === v.user.id && <span className="text-muted"> (you)</span>}</Td>
                <Td className="text-muted">{m.email}</Td>
                <Td>
                  {admin && m.role !== 'owner' ? (
                    <form action={roleAction} className="flex items-center gap-2">
                      <input type="hidden" name="user" value={m.user_id} />
                      <label className="sr-only" htmlFor={`r-${m.user_id}`}>Role of {m.name}</label>
                      <select id={`r-${m.user_id}`} name="role" defaultValue={m.role} className="h-8 rounded border border-line-strong bg-surface px-2 text-sm">
                        {v.ws.role === 'owner' && <option value="admin">admin</option>}<option value="analyst">analyst</option><option value="viewer">viewer</option>
                      </select>
                      <button className="text-sm text-accent hover:underline">Save</button>
                    </form>
                  ) : <Badge tone={m.role === 'owner' ? 'accent' : 'neutral'}>{m.role}</Badge>}
                </Td>
                <Td className="text-muted">{fmtDate(m.created_at, v.user.timezone)}</Td>
                <Td right>
                  {(admin && m.role !== 'owner') || (m.user_id === v.user.id && m.role !== 'owner') ? (
                    <form action={removeMemberAction}><input type="hidden" name="user" value={m.user_id} /><button className="text-sm text-crit hover:underline">{m.user_id === v.user.id ? 'Leave' : 'Remove'}</button></form>
                  ) : null}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Panel>
      {admin ? (
        <>
          <Panel title="Invite someone">
            {!v.user.email_verified_at && <p className="mb-3 rounded border border-line bg-warn-soft p-2.5 text-sm text-warn">Verify your email before inviting members.</p>}
            <ActionForm action={inviteAction} submit="Send invitation" className="grid gap-4 sm:grid-cols-[1fr_160px_auto] sm:items-end [&_p]:sm:col-span-3">
              <Field label="Email" htmlFor="inv-email"><Input id="inv-email" name="email" type="email" required /></Field>
              <Field label="Role" htmlFor="inv-role"><Select id="inv-role" name="role" defaultValue="analyst">{v.ws.role === 'owner' && <option value="admin">Admin</option>}<option value="analyst">Analyst</option><option value="viewer">Viewer</option></Select></Field>
            </ActionForm>
            <p className="mt-3 text-xs text-muted">Viewers read. Analysts edit portfolios, snapshots and limits and acknowledge alerts. Admins also manage members, locked limits, API keys and webhooks. Only the owner manages billing.</p>
          </Panel>
          {invites.length > 0 && (
            <Panel title="Pending invitations" className="[&>div]:p-0">
              <Table caption="Pending invitations"><thead><tr><Th>Email</Th><Th>Role</Th><Th>Expires</Th><Th><span className="sr-only">Actions</span></Th></tr></thead>
                <tbody>{invites.map((i) => <tr key={i.id}><Td>{i.email}</Td><Td>{i.role}</Td><Td className="text-muted">{fmtDate(i.expires_at, v.user.timezone)}</Td><Td right><form action={revokeInviteAction}><input type="hidden" name="id" value={i.id} /><button className="text-sm text-crit hover:underline">Revoke</button></form></Td></tr>)}</tbody>
              </Table>
            </Panel>
          )}
        </>
      ) : <p className="text-sm text-muted">Only admins and the owner manage members. Your role is {v.ws.role}.</p>}
    </div>
  )
}
