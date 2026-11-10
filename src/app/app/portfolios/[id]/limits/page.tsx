import Link from 'next/link'
import { LimitForm } from '@/components/app/limit-form'
import { LimitBar } from '@/components/risk/bars'
import { ActionForm, Field, Select } from '@/components/ui/form'
import { Badge, Empty, Panel } from '@/components/ui/bits'
import { limitReadings, LIMIT_TEMPLATES } from '@/server/limits'
import { can } from '@/server/principal'
import { METRIC_DEFS, OP_WORD, formatHeadroom, formatValue } from '@/risk/limits'
import { portfolioCtx } from '../../_data'
import { createLimitAction, deleteLimitAction, templateAction, updateLimitAction } from '../../actions'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Limits' }

export default async function LimitsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const c = await portfolioCtx(id)
  const readings = await limitReadings(c.p, id)
  const isAdmin = can(c.p, 'manage')
  return (
    <div className="space-y-6">
      <Panel title="Status">
        {readings.length === 0 ? <Empty title="No limits yet">A limit is a rule that must hold, such as &quot;single position weight at most 15%&quot;. Add one below or start from a template.</Empty> : (
          <div className="divide-y divide-line">
            {readings.map((l) => (
              <div key={l.id}>
                <LimitBar name={l.name} scope={l.scopeLabel} valueText={formatValue(l.metric, l.value)} thresholdText={formatValue(l.metric, Number(l.threshold))} opText={OP_WORD[l.operator]} value={l.value} threshold={Number(l.threshold)} op={l.operator} status={l.status} headroomText={formatHeadroom(l.metric, l.headroom)} sev={l.severity} />
                <p className="-mt-1 mb-2 flex flex-wrap items-center gap-2 text-xs text-muted">
                  {!l.enabled && <Badge tone="neutral">disabled</Badge>}{l.locked && <Badge tone="warn">locked, admins only</Badge>}
                  <span>cooldown {l.cooldown_minutes} min</span>
                  {l.alertId && <Link href={`/app/alerts/${l.alertId}`} className="text-accent underline">Open alert ({l.alertStatus?.toLowerCase()})</Link>}
                </p>
              </div>
            ))}
          </div>
        )}
      </Panel>
      {c.canEdit && (
        <>
          <Panel title="Add a limit">
            <LimitForm action={createLimitAction} portfolioId={id} canLock={isAdmin} submit="Save limit" />
          </Panel>
          {readings.length === 0 && (
            <Panel title="Or start from a template">
              <ActionForm action={templateAction} submit="Add the template's limits" keep>
                <input type="hidden" name="portfolio" value={id} />
                <Field label="Template" htmlFor="tpl"><Select id="tpl" name="template" defaultValue="balanced">{Object.entries(LIMIT_TEMPLATES).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}</Select></Field>
              </ActionForm>
            </Panel>
          )}
          {readings.length > 0 && (
            <Panel title="Edit or remove">
              <div className="divide-y divide-line">
                {readings.map((l) => {
                  const locked = l.locked && !isAdmin
                  return (
                    <details key={l.id} className="py-3">
                      <summary className="cursor-pointer text-sm font-medium">{l.name} <span className="font-normal text-muted">{METRIC_DEFS[l.metric].label} {l.operator} {formatValue(l.metric, Number(l.threshold))}</span></summary>
                      <div className="mt-4">
                        {locked ? <p className="text-sm text-muted">This limit is locked. Only admins and the owner can change or delete it.</p> : (
                          <>
                            <LimitForm action={updateLimitAction} portfolioId={id} canLock={isAdmin} submit="Save changes" d={{ id: l.id, version: l.version, name: l.name, metric: l.metric, dim: l.scope.dim === 'portfolio' ? 'sector' : l.scope.dim, bucket: 'bucket' in l.scope ? l.scope.bucket : '*', operator: l.operator, threshold: Number(l.threshold), severity: l.severity, cooldown: l.cooldown_minutes, enabled: l.enabled, locked: l.locked }} />
                            <form action={deleteLimitAction} className="mt-3"><input type="hidden" name="id" value={l.id} /><button className="text-sm text-crit hover:underline">Delete this limit</button></form>
                          </>
                        )}
                      </div>
                    </details>
                  )
                })}
              </div>
            </Panel>
          )}
        </>
      )}
      {!c.canEdit && <p className="text-sm text-muted">Your role ({c.v.ws.role}) reads limits but does not change them.</p>}
    </div>
  )
}
