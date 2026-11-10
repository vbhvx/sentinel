import Link from 'next/link'
import { notFound } from 'next/navigation'
import { WeightBars } from '@/components/risk/bars'
import { ActionForm, Field, Textarea } from '@/components/ui/form'
import { Panel, SevBadge, StatusBadge, Table, Td, Th, fmtDate } from '@/components/ui/bits'
import { AppError } from '@/server/errors'
import { getAlert } from '@/server/alerts'
import { can, userPrincipal } from '@/server/principal'
import { requireViewer } from '@/server/session'
import { METRIC_DEFS, formatValue } from '@/risk/limits'
import type { Metric } from '@/risk/limits'
import { acknowledgeAction, resolveAction } from '../actions'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Alert' }

export default async function AlertPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const v = await requireViewer()
  const p = userPrincipal(v.user, v.ws.id, v.ws.role)
  let g
  try { g = await getAlert(p, id) } catch (e) { if (e instanceof AppError && e.code === 'NOT_FOUND') notFound(); throw e }
  const { alert: a, portfolio, events } = g
  const metric = a.metric as Metric
  const known = metric in METRIC_DEFS
  const fmt = (x: number) => (known ? formatValue(metric, x) : String(x))
  const ack = can(p, 'ack')
  const dim = a.contributors.length ? a.contributors : []
  return (
    <div className="space-y-6">
      <p className="text-sm"><Link href="/app/alerts" className="text-accent hover:underline">&larr; Alerts</Link></p>
      <div>
        <div className="flex flex-wrap items-center gap-3"><SevBadge sev={a.severity} /><StatusBadge status={a.status} />{a.escalated && <span className="text-sm text-crit">escalated</span>}</div>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight">{a.title}</h1>
        <p className="mt-1 text-sm text-muted">On <Link href={`/app/portfolios/${portfolio.id}`} className="text-accent underline">{portfolio.name}</Link>, as of {a.as_of ? fmtDate(a.as_of) : 'n/a'}. Opened {fmtDate(a.first_breached_at, v.user.timezone)}, last evaluated {fmtDate(a.last_evaluated_at, v.user.timezone)}.</p>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <Panel title="The numbers">
            <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
              <div><dt className="text-xs text-muted">Current value</dt><dd className="num mt-1 text-2xl font-semibold">{fmt(a.current_value)}</dd></div>
              <div><dt className="text-xs text-muted">Rule</dt><dd className="num mt-1 text-2xl font-semibold">{a.operator} {fmt(a.threshold)}</dd></div>
              <div><dt className="text-xs text-muted">Scope</dt><dd className="mt-1">{a.scope_label || 'portfolio'}</dd></div>
            </dl>
            {known && <p className="mt-4 text-xs text-muted">{METRIC_DEFS[metric].what}</p>}
          </Panel>
          <Panel title="Contributors: what drives the number">
            {dim.length === 0 ? <p className="text-sm text-muted">No contributors were recorded for this alert.</p> : (
              <>
                <WeightBars title="Contributors by weight of NAV" bars={dim.map((c) => ({ key: c.key, label: c.key, value: c.weight }))} mark={known && METRIC_DEFS[metric].kind === 'pct' && a.operator.startsWith('<') && a.kind === 'LIMIT' && metric === 'max_position_weight' ? a.threshold : undefined} markLabel="the limit" />
                <div className="mt-4 overflow-hidden rounded border border-line"><Table caption="Contributors"><thead><tr><Th>Contributor</Th><Th right>Weight of NAV</Th><Th right>Share of the metric</Th></tr></thead>
                  <tbody>{dim.map((c) => <tr key={c.key}><Td className="font-medium">{c.key}</Td><Td right mono>{(c.weight * 100).toFixed(1)}%</Td><Td right mono>{c.share === undefined ? '' : `${(c.share * 100).toFixed(1)}%`}</Td></tr>)}</tbody></Table></div>
              </>
            )}
            <p className="mt-3 text-xs text-muted"><Link href={`/app/portfolios/${portfolio.id}/exposure`} className="text-accent underline">Open exposure</Link> for the full drill-down.</p>
          </Panel>
        </div>
        <div className="space-y-6">
          {a.status === 'ACKNOWLEDGED' && (
            <Panel title="Acknowledged"><p className="text-sm">{a.acknowledged_at ? `On ${fmtDate(a.acknowledged_at, v.user.timezone)}` : ''}</p>{a.ack_note && <blockquote className="mt-2 border-l-2 border-line-strong pl-3 text-sm text-ink-2">{a.ack_note}</blockquote>}</Panel>
          )}
          {ack && a.status === 'OPEN' && (
            <Panel title="Acknowledge">
              <ActionForm action={acknowledgeAction} submit="Acknowledge with this note">
                <input type="hidden" name="id" value={a.id} />
                <Field label="Note" htmlFor="ack-note" hint="Why this is known or accepted. Plain text, up to 1000 characters."><Textarea id="ack-note" name="note" maxLength={1000} rows={3} /></Field>
              </ActionForm>
            </Panel>
          )}
          {ack && a.status !== 'RESOLVED' && (
            <Panel title="Resolve by hand">
              <ActionForm action={resolveAction} submit="Resolve" variant="secondary">
                <input type="hidden" name="id" value={a.id} />
                <p className="text-sm text-ink-2">It resolves by itself once the number is back inside the line by 5% of the threshold. Resolve by hand only if the cause is gone; a real breach reopens as a new alert at the next snapshot.</p>
              </ActionForm>
            </Panel>
          )}
          {!ack && <p className="text-sm text-muted">Your role ({v.ws.role}) reads alerts; analysts and above acknowledge them.</p>}
          <Panel title="History" className="[&>div]:p-0">
            <ol className="divide-y divide-line text-sm">
              {events.map((e) => (
                <li key={e.id} className="px-4 py-2.5">
                  <p><span className="font-medium">{e.type.replace(/_/g, ' ')}</span> <span className="text-muted">by {e.actor}</span></p>
                  <p className="text-xs text-muted">{fmtDate(e.at, v.user.timezone)}{typeof e.payload.value === 'number' ? `, value ${fmt(e.payload.value as number)}` : ''}{typeof e.payload.note === 'string' && e.payload.note ? `, note: ${e.payload.note}` : ''}{typeof e.payload.reason === 'string' ? `, ${e.payload.reason}` : ''}</p>
                </li>
              ))}
            </ol>
          </Panel>
        </div>
      </div>
    </div>
  )
}
