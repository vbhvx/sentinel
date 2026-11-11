import { route } from '@/server/api'
import { v1 } from '@/server/v1'

export const GET = route(v1.alertsList, { perm: 'read', scope: 'alert:read' })
export const dynamic = 'force-dynamic'
