import { route } from '@/server/api'
import { v1 } from '@/server/v1'

export const DELETE = route(v1.keyRevoke, { perm: 'manage' })
export const dynamic = 'force-dynamic'
