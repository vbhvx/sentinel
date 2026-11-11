import { route } from '@/server/api'
import { v1 } from '@/server/v1'

export const POST = route(v1.whatIf, { perm: 'read', scope: 'risk:read' })
export const dynamic = 'force-dynamic'
