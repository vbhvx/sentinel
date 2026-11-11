import { route } from '@/server/api'
import { v1 } from '@/server/v1'

export const GET = route(v1.webhooksList, { perm: 'manage' })
export const POST = route(v1.webhookCreate, { perm: 'manage' })
export const dynamic = 'force-dynamic'
