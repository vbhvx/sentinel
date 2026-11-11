import { route } from '@/server/api'
import { v1 } from '@/server/v1'

export const GET = route(v1.classificationsList, { perm: 'read', scope: 'risk:read' })
export const POST = route(v1.classificationUpsert, { perm: 'edit' })
export const dynamic = 'force-dynamic'
