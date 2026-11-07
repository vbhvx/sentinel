import { AppError } from './errors'
import type { UserRow } from './identity'
import type { KeyPrincipal } from './apikeys'
import type { Role, Scope } from '@/lib/plans'

/** Who is acting: a signed-in member (role) or an API key (scopes). Both are bound to exactly one workspace. */
export interface Principal {
  type: 'user' | 'api_key'
  id: string
  label: string
  workspaceId: string
  role?: Role
  scopes?: Scope[]
  user?: UserRow
}

/**
 * read: look at risk and alerts. ack: acknowledge or resolve alerts. edit: portfolios, snapshots, limits (analyst and up).
 * manage: members, keys, webhooks, workspace settings (admin and up). owner: billing and deleting the workspace.
 */
export type Capability = 'read' | 'ack' | 'edit' | 'manage' | 'owner'

export const userPrincipal = (user: UserRow, workspaceId: string, role: Role): Principal => ({ type: 'user', id: user.id, label: user.email, workspaceId, role, user })
export const keyPrincipal = (k: KeyPrincipal): Principal => ({ type: 'api_key', id: k.keyId, label: `key:${k.name}`, workspaceId: k.workspaceId, scopes: k.scopes })

const MATRIX: Record<Role, Capability[]> = {
  viewer: ['read'],
  analyst: ['read', 'ack', 'edit'],
  admin: ['read', 'ack', 'edit', 'manage'],
  owner: ['read', 'ack', 'edit', 'manage', 'owner'],
}

export function can(p: Principal, cap: Capability): boolean {
  return p.type === 'user' ? MATRIX[p.role!].includes(cap) : false
}

export function assertCan(p: Principal, cap: Capability): void {
  if (can(p, cap)) return
  const what = cap === 'edit' ? 'edit portfolios, snapshots or limits' : cap === 'ack' ? 'acknowledge alerts' : cap === 'manage' ? 'manage members, keys or webhooks' : 'change billing or delete the workspace'
  throw new AppError('FORBIDDEN', p.type === 'api_key' ? 'API keys cannot do that; use a signed-in session.' : `Your role (${p.role}) cannot ${what}.`)
}

export function assertScope(p: Principal, scope: Scope): void {
  if (p.type === 'user') return
  if (!(p.scopes ?? []).includes(scope)) throw new AppError('FORBIDDEN', `This key lacks the ${scope} scope.`)
}
