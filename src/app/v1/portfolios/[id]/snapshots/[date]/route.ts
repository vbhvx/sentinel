import { route } from '@/server/api'
import { v1 } from '@/server/v1'

export const PUT = route(v1.snapshotPut, { perm: 'edit', scope: 'snapshot:write' })
export const dynamic = 'force-dynamic'
