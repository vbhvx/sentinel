import { route } from '@/server/api'
import { v1 } from '@/server/v1'

export const POST = route(v1.snapshotsCsv, { perm: 'edit', scope: 'snapshot:write' })
export const dynamic = 'force-dynamic'
