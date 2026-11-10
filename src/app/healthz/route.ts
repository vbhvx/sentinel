import { route } from '@/server/api'

export const dynamic = 'force-dynamic'
export const GET = route(async () => ({ status: 'ok' }), { perm: 'public' })
