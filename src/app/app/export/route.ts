import { audit, searchAudit } from '@/server/audit'
import { csvCell } from '@/risk/csv'
import { route } from '@/server/api'
import { exportMetricsCsv } from '@/server/analysis'
import { confirmPassword } from '@/server/identity'
import { AppError } from '@/server/errors'
import { assertCan } from '@/server/principal'
import { take } from '@/server/ratelimit'

export const dynamic = 'force-dynamic'

/**
 * Metrics export, for one portfolio or the whole workspace. A same-origin POST (the route wrapper refuses cross-site writes) that repeats the
 * password (fresh re-authentication), because an export copies data out. Session only: API keys never reach it. The CSV is neutralised
 * against spreadsheet formulas.
 */
export const POST = route(async (c) => {
  const p = c.p
  const user = p.user!
  const rl = take(`export:${user.id}`, 0.1, 5)
  if (!rl.ok) throw new AppError('RATE_LIMITED', 'Too many exports. Wait a moment.', { retry_after: rl.retryAfterSec })
  const fd = await c.req.formData()
  await confirmPassword(user, String(fd.get('password') ?? ''))
  const csvHeaders = (name: string) => ({ 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store' })
  if (String(fd.get('kind') ?? '') === 'audit') {
    assertCan(p, 'manage')
    const rows = await searchAudit(p.workspaceId, { q: String(fd.get('q') ?? '') || undefined, limit: 500 })
    const csv = ['id,time,actor,action,target,details,ip', ...rows.map((r) => [r.id, r.created_at.toISOString(), r.actor_label, r.action, r.target, JSON.stringify(r.metadata), r.ip].map(csvCell).join(','))].join('\n') + '\n'
    await audit({ workspaceId: p.workspaceId, actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'audit.export', target: 'workspace' })
    return new Response(csv, { headers: csvHeaders('audit.csv') })
  }
  const pid = String(fd.get('portfolio') ?? '')
  const { filename, csv } = await exportMetricsCsv(p, pid || undefined)
  await audit({ workspaceId: p.workspaceId, actorType: 'user', actorId: user.id, actorLabel: user.email, action: 'metrics.export', target: pid || 'workspace' })
  return new Response(csv, { headers: csvHeaders(filename) })
}, { perm: 'read' })
