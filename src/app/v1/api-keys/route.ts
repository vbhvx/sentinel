import { route } from '@/server/api'
import { v1 } from '@/server/v1'

export const GET = route(v1.keysList, { perm: 'manage' })
export const POST = route(v1.keyCreate, { perm: 'manage' })
export const dynamic = 'force-dynamic'
