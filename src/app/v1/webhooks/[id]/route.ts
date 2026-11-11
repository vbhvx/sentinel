import { route } from '@/server/api'
import { v1 } from '@/server/v1'

export const PATCH = route(v1.webhookPatch, { perm: 'manage' })
export const DELETE = route(v1.webhookDelete, { perm: 'manage' })
export const dynamic = 'force-dynamic'
