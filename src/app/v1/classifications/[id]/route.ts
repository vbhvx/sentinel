import { route } from '@/server/api'
import { v1 } from '@/server/v1'

export const DELETE = route(v1.classificationDelete, { perm: 'edit' })
export const dynamic = 'force-dynamic'
