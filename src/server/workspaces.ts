import { z } from 'zod'
import { audit } from './audit'
import { hashSecret, randomToken } from './crypto'
import { one, query, tx } from './db'
import { AppError } from './errors'
import { confirmPassword, uniqueSlug } from './identity'
import type { UserRow } from './identity'
import { absUrl, sendMail } from './mail'
import { notify } from './notifications'
import { atLeast } from '@/lib/plans'
import type { PlanId, Role } from '@/lib/plans'

export interface WorkspaceRow { id: string; name: string; slug: string; owner_id: string; plan: PlanId; created_at: Date }
export interface Member { user_id: string; name: string; email: string; role: Role; created_at: Date }

export async function listWorkspaces(userId: string) {
  return query<WorkspaceRow & { role: Role }>(
    `SELECT w.*, m.role FROM workspaces w JOIN memberships m ON m.workspace_id = w.id WHERE m.user_id = $1 ORDER BY w.created_at`,
    [userId],
  )
}

export async function membership(userId: string, workspaceId: string): Promise<{ role: Role; ws: WorkspaceRow } | null> {
  const r = await one<WorkspaceRow & { role: Role }>(
    `SELECT w.*, m.role FROM workspaces w JOIN memberships m ON m.workspace_id = w.id WHERE m.user_id = $1 AND w.id = $2`,
    [userId, workspaceId],
  )
  if (!r) return null
  const { role, ...ws } = r
  return { role, ws }
}

export function requireRole(role: Role, min: Role, what = 'do that'): void {
  if (!atLeast(role, min)) throw new AppError('FORBIDDEN', `Your role (${role}) cannot ${what}.`)
}

const nameSchema = z.string().trim().min(2, 'Name the workspace (2 to 60 characters).').max(60)

export async function createWorkspace(user: UserRow, name: string): Promise<WorkspaceRow> {
  const n = nameSchema.safeParse(name)
  if (!n.success) throw new AppError('BAD_REQUEST', n.error.issues[0]!.message)
  return tx(async (t) => {
    const ws = (await t.one<WorkspaceRow>(`INSERT INTO workspaces(name, slug, owner_id) VALUES ($1,$2,$3) RETURNING *`, [n.data, await uniqueSlug(t, n.data), user.id]))!
    await t.rows(`INSERT INTO memberships(workspace_id, user_id, role) VALUES ($1,$2,'owner')`, [ws.id, user.id])
    await t.rows(`INSERT INTO subscriptions(workspace_id, plan) VALUES ($1,'free')`, [ws.id])
    return ws
  })
}

const slugSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/, 'The address uses 3 to 40 lower-case letters, digits and hyphens, and cannot start or end with a hyphen.')

/** Name and address of a workspace. The address identifies the workspace in links and the switcher. */
export async function configureWorkspace(user: UserRow, workspaceId: string, input: { name: string; slug: string }): Promise<WorkspaceRow> {
  const m = await membership(user.id, workspaceId)
  if (!m) throw new AppError('NOT_FOUND', 'Workspace not found.')
  requireRole(m.role, 'admin', 'configure the workspace')
  const n = nameSchema.safeParse(input.name)
  if (!n.success) throw new AppError('BAD_REQUEST', n.error.issues[0]!.message)
  const sl = slugSchema.safeParse(input.slug)
  if (!sl.success) throw new AppError('BAD_REQUEST', sl.error.issues[0]!.message)
  if (['new', 'api', 'app', 'settings', 'help'].includes(sl.data)) throw new AppError('CONFLICT', 'That address is reserved.')
  if (await one('SELECT 1 AS x FROM workspaces WHERE slug = $1 AND id <> $2', [sl.data, workspaceId])) throw new AppError('CONFLICT', 'That address is taken. Choose another.')
  const r = (await one<WorkspaceRow>('UPDATE workspaces SET name = $2, slug = $3 WHERE id = $1 RETURNING *', [workspaceId, n.data, sl.data]))!
  await audit({ workspaceId, actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'workspace.configure', metadata: { name: n.data, slug: sl.data } })
  return r
}

export async function deleteWorkspace(user: UserRow, workspaceId: string, password: string): Promise<void> {
  const m = await membership(user.id, workspaceId)
  if (!m) throw new AppError('NOT_FOUND', 'Workspace not found.')
  requireRole(m.role, 'owner', 'delete the workspace')
  await confirmPassword(user, password)
  const mine = await listWorkspaces(user.id)
  if (mine.length <= 1) throw new AppError('CONFLICT', 'You need at least one workspace. Create another before deleting this one.')
  await query('DELETE FROM workspaces WHERE id = $1', [workspaceId])
}

// ------------------------------------------------------------------------------------------------ members

export async function listMembers(workspaceId: string): Promise<Member[]> {
  return query<Member>(
    `SELECT m.user_id, u.name, u.email, m.role, m.created_at FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.workspace_id = $1 ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'analyst' THEN 2 ELSE 3 END, u.name`,
    [workspaceId],
  )
}

export async function listInvitations(workspaceId: string) {
  return query<{ id: string; email: string; role: Role; expires_at: Date; created_at: Date }>(
    `SELECT id, email, role, expires_at, created_at FROM invitations
      WHERE workspace_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC`,
    [workspaceId],
  )
}

export async function inviteMember(user: UserRow, workspaceId: string, emailIn: string, role: string): Promise<string> {
  const m = await membership(user.id, workspaceId)
  if (!m) throw new AppError('NOT_FOUND', 'Workspace not found.')
  requireRole(m.role, 'admin', 'invite members')
  if (!user.email_verified_at) throw new AppError('EMAIL_UNVERIFIED', 'Verify your email before inviting members.')
  const email = z.string().trim().toLowerCase().email().safeParse(emailIn)
  const r = z.enum(['admin', 'analyst', 'viewer']).safeParse(role)
  if (!email.success) throw new AppError('BAD_REQUEST', 'Enter a valid email address.')
  if (!r.success) throw new AppError('BAD_REQUEST', 'Choose admin, analyst or viewer.')
  if (r.data === 'admin' && m.role !== 'owner') throw new AppError('FORBIDDEN', 'Only the owner can invite admins.')
  if (await one('SELECT 1 AS x FROM memberships mm JOIN users u ON u.id = mm.user_id WHERE mm.workspace_id = $1 AND u.email = $2', [workspaceId, email.data])) {
    throw new AppError('CONFLICT', 'That person is already a member.')
  }
  const raw = randomToken(32)
  await query(`UPDATE invitations SET revoked_at = now() WHERE workspace_id = $1 AND email = $2 AND accepted_at IS NULL AND revoked_at IS NULL`, [workspaceId, email.data])
  await query(
    `INSERT INTO invitations(workspace_id, email, role, token_hash, invited_by, expires_at) VALUES ($1,$2,$3,$4,$5, now() + interval '7 days')`,
    [workspaceId, email.data, r.data, hashSecret(raw), user.id],
  )
  const link = absUrl(`/invite/${raw}`)
  await sendMail(email.data, `${user.name} invited you to ${m.ws.name} on Sentinel`, `You were invited as ${r.data}. Accept here:\n${link}\n\nThe link works once and expires in 7 days.`, link)
  const existing = await one<{ id: string }>('SELECT id FROM users WHERE email = $1', [email.data])
  if (existing) await notify(existing.id, 'invites', `Invitation to ${m.ws.name}`, `${user.name} invited you as ${r.data}.`, link)
  await audit({ workspaceId, actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'member.invite', target: email.data, metadata: { role: r.data } })
  return raw
}

export async function revokeInvitation(user: UserRow, workspaceId: string, id: string): Promise<void> {
  const m = await membership(user.id, workspaceId)
  if (!m) throw new AppError('NOT_FOUND', 'Workspace not found.')
  requireRole(m.role, 'admin', 'revoke invitations')
  await query('UPDATE invitations SET revoked_at = now() WHERE id = $1 AND workspace_id = $2', [id, workspaceId])
}

export async function previewInvite(raw: string) {
  return one<{ id: string; email: string; role: Role; workspace_name: string; workspace_id: string }>(
    `SELECT i.id, i.email, i.role, w.name AS workspace_name, w.id AS workspace_id FROM invitations i JOIN workspaces w ON w.id = i.workspace_id
      WHERE i.token_hash = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()`,
    [hashSecret(raw)],
  )
}

export async function acceptInvite(user: UserRow, raw: string): Promise<string> {
  const inv = await previewInvite(raw)
  if (!inv) throw new AppError('NOT_FOUND', 'This invitation is invalid, used or expired.')
  if (inv.email.toLowerCase() !== user.email.toLowerCase()) throw new AppError('FORBIDDEN', `This invitation was sent to ${inv.email}. Log in with that address.`)
  if (!user.email_verified_at) throw new AppError('EMAIL_UNVERIFIED', 'Verify your email first, then open the invitation again.')
  await tx(async (t) => {
    await t.rows(`UPDATE invitations SET accepted_at = now() WHERE id = $1`, [inv.id])
    await t.rows(`INSERT INTO memberships(workspace_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [inv.workspace_id, user.id, inv.role])
  })
  await audit({ workspaceId: inv.workspace_id, actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'member.join', metadata: { role: inv.role } })
  return inv.workspace_id
}

export async function changeMemberRole(user: UserRow, workspaceId: string, targetId: string, role: string): Promise<void> {
  const m = await membership(user.id, workspaceId)
  if (!m) throw new AppError('NOT_FOUND', 'Workspace not found.')
  requireRole(m.role, 'admin', 'change roles')
  const r = z.enum(['admin', 'analyst', 'viewer']).safeParse(role)
  if (!r.success) throw new AppError('BAD_REQUEST', 'Choose admin, analyst or viewer.')
  const target = await membership(targetId, workspaceId)
  if (!target) throw new AppError('NOT_FOUND', 'Member not found.')
  if (target.role === 'owner') throw new AppError('FORBIDDEN', 'The owner role cannot be changed.')
  if ((target.role === 'admin' || r.data === 'admin') && m.role !== 'owner') throw new AppError('FORBIDDEN', 'Only the owner can grant or change admin access.')
  await query('UPDATE memberships SET role = $3 WHERE workspace_id = $1 AND user_id = $2', [workspaceId, targetId, r.data])
  await audit({ workspaceId, actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'member.role_change', target: targetId, metadata: { from: target.role, to: r.data } })
}

export async function removeMember(user: UserRow, workspaceId: string, targetId: string): Promise<void> {
  const m = await membership(user.id, workspaceId)
  if (!m) throw new AppError('NOT_FOUND', 'Workspace not found.')
  const self = targetId === user.id
  if (!self) requireRole(m.role, 'admin', 'remove members')
  const target = await membership(targetId, workspaceId)
  if (!target) throw new AppError('NOT_FOUND', 'Member not found.')
  if (target.role === 'owner') throw new AppError('FORBIDDEN', 'The owner cannot be removed. Delete the workspace instead.')
  if (target.role === 'admin' && m.role !== 'owner' && !self) throw new AppError('FORBIDDEN', 'Only the owner can remove admins.')
  await query('DELETE FROM memberships WHERE workspace_id = $1 AND user_id = $2', [workspaceId, targetId])
  await audit({ workspaceId, actorType: 'user', actorId: user.id, actorLabel: user.email, action: self ? 'member.leave' : 'member.remove', target: targetId })
}
