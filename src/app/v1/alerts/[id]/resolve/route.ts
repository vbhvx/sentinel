import { route } from '@/server/api'
import { v1 } from '@/server/v1'

export const POST = route(v1.alertResolve, { perm: 'ack' })
export const dynamic = 'force-dynamic'
