import { route } from '@/server/api'
import { v1 } from '@/server/v1'

export const GET = route(v1.portfolios, { perm: 'read', scope: 'risk:read' })
export const POST = route(v1.portfolioCreate, { perm: 'edit', scope: 'snapshot:write' })
export const dynamic = 'force-dynamic'
