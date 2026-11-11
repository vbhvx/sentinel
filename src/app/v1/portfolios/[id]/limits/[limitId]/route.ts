import { route } from '@/server/api'
import { v1 } from '@/server/v1'

export const PUT = route(v1.limitUpdate, { perm: 'edit' })
export const PATCH = route(v1.limitUpdate, { perm: 'edit' })
export const DELETE = route(v1.limitDelete, { perm: 'edit' })
export const dynamic = 'force-dynamic'
