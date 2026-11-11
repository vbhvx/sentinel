import { route } from '@/server/api'
import { v1 } from '@/server/v1'

export const GET = route(v1.snapshotsList, { perm: 'read', scope: 'risk:read' })
export const dynamic = 'force-dynamic'
