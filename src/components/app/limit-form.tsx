import { ActionForm, Check, Field, Input, Select } from '@/components/ui/form'
import type { FormAction } from '@/components/ui/form'
import { METRICS, METRIC_DEFS, OPERATORS, SCOPE_DIMS, SEVERITIES, toTyped } from '@/risk/limits'
import type { Metric, Operator, Severity } from '@/risk/limits'
import { DIM_LABEL } from '@/risk/types'

export interface LimitDefaults { id?: string; version?: number; name?: string; metric?: Metric; dim?: string; bucket?: string; operator?: Operator; threshold?: number; severity?: Severity; cooldown?: number; enabled?: boolean; locked?: boolean }

const UNIT: Record<string, string> = { pct: 'percent, for example 15', points: 'percentage points, for example 90', ratio: 'a number between 0 and 1', x: 'times NAV, for example 1.2', num: 'a count, for example 8', money: 'an amount in the portfolio currency' }

/** One form for creating and editing a limit. Percentages are typed as percentages and stored as ratios. */
export function LimitForm({ action, portfolioId, d = {}, canLock, submit }: { action: FormAction; portfolioId: string; d?: LimitDefaults; canLock: boolean; submit: string }) {
  const uid = d.id ?? 'new'
  return (
    <ActionForm action={action} submit={submit} keep={!!d.id} className="space-y-4">
      <input type="hidden" name="portfolio" value={portfolioId} />
      {d.id && <><input type="hidden" name="id" value={d.id} /><input type="hidden" name="version" value={d.version} /></>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Metric" htmlFor={`m-${uid}`} hint={d.metric ? METRIC_DEFS[d.metric].what : 'What the limit watches.'}>
          <Select id={`m-${uid}`} name="metric" defaultValue={d.metric ?? 'max_position_weight'}>{METRICS.map((m) => <option key={m} value={m}>{METRIC_DEFS[m].label}</option>)}</Select>
        </Field>
        <Field label="Rule" htmlFor={`o-${uid}`} hint="The rule that must hold.">
          <Select id={`o-${uid}`} name="operator" defaultValue={d.operator ?? '<='}>{OPERATORS.map((o) => <option key={o} value={o}>{o === '<=' ? 'at most (<=)' : o === '<' ? 'below (<)' : o === '>=' ? 'at least (>=)' : 'above (>)'}</option>)}</Select>
        </Field>
        <Field label="Threshold" htmlFor={`t-${uid}`} hint={d.metric ? `Typed as ${UNIT[METRIC_DEFS[d.metric].kind]}.` : 'Percentages are typed as percentages (15 for 15%).'}>
          <Input id={`t-${uid}`} name="threshold" inputMode="decimal" required defaultValue={d.threshold !== undefined && d.metric ? String(toTyped(d.metric, d.threshold)) : '15'} />
        </Field>
        <Field label="Bucket dimension" htmlFor={`dim-${uid}`} hint="Only for bucket weight limits.">
          <Select id={`dim-${uid}`} name="dim" defaultValue={d.dim ?? 'sector'}>{SCOPE_DIMS.map((x) => <option key={x} value={x}>{DIM_LABEL[x]}</option>)}</Select>
        </Field>
        <Field label="Bucket" htmlFor={`b-${uid}`} hint="A name such as Technology, or * for the largest bucket."><Input id={`b-${uid}`} name="bucket" defaultValue={d.bucket ?? '*'} maxLength={60} /></Field>
        <Field label="Severity" htmlFor={`s-${uid}`}><Select id={`s-${uid}`} name="severity" defaultValue={d.severity ?? 'WARN'}>{SEVERITIES.map((x) => <option key={x} value={x}>{x === 'INFO' ? 'Info' : x === 'WARN' ? 'Warning' : 'Critical'}</option>)}</Select></Field>
        <Field label="Cooldown (minutes)" htmlFor={`c-${uid}`} hint="Suppresses repeat notifications."><Input id={`c-${uid}`} name="cooldown" type="number" min={0} max={10080} defaultValue={d.cooldown ?? 60} /></Field>
        <Field label="Name" htmlFor={`n-${uid}`} hint="Optional."><Input id={`n-${uid}`} name="name" maxLength={80} defaultValue={d.name ?? ''} /></Field>
      </div>
      <div className="flex flex-wrap gap-6">
        {d.id && <Check name="enabled" label="Enabled" defaultChecked={d.enabled !== false} />}
        {canLock && <Check name="locked" label="Locked (only admins can change it)" defaultChecked={!!d.locked} />}
      </div>
    </ActionForm>
  )
}
