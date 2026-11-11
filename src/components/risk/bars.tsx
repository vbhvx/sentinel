import { cn } from '@/lib/cn'
import { SevBadge } from '@/components/ui/bits'
import type { Sev } from '@/components/ui/bits'
import type { LimitStatus } from '@/risk/limits'

export interface Bar { key: string; label: string; value: number; note?: string }

/** Ranked horizontal bars. `mark` draws a threshold tick across every row (for example the 15% position limit). */
export function WeightBars({ bars, mark, markLabel, title, total }: { bars: Bar[]; mark?: number; markLabel?: string; title: string; total?: number }) {
  const max = Math.max(...bars.map((b) => b.value), mark ?? 0, 0.0001) * 1.08
  return (
    <figure aria-label={title}>
      <ul className="space-y-2">
        {bars.map((b) => (
          <li key={b.key} className="grid grid-cols-[5.5rem_1fr_3.6rem] items-center gap-3 text-sm sm:grid-cols-[7rem_1fr_4rem]">
            <span className="truncate">{b.label}</span>
            <span className="relative h-2.5 rounded-sm bg-surface-2" aria-hidden>
              <span className={cn('absolute inset-y-0 left-0 rounded-sm', mark !== undefined && b.value > mark ? 'bg-crit' : 'bg-accent')} style={{ width: `${(b.value / max) * 100}%` }} />
              {mark !== undefined && <span className="absolute -inset-y-1 w-0.5 bg-ink" style={{ left: `${(mark / max) * 100}%` }} />}
            </span>
            <span className="num text-right">{(b.value * 100).toFixed(1)}%</span>
            {mark !== undefined && b.value > mark && <span className="col-span-3 -mt-1 text-xs text-crit">Over the {(mark * 100).toFixed(0)}% mark{b.note ? `: ${b.note}` : ''}</span>}
          </li>
        ))}
      </ul>
      {(mark !== undefined || total !== undefined) && (
        <figcaption className="mt-3 text-xs text-muted">
          {mark !== undefined && <>The black tick is {markLabel ?? 'the limit'} at {(mark * 100).toFixed(0)}%. </>}
          {total !== undefined && <>Shown positions add up to {(total * 100).toFixed(1)}%.</>}
        </figcaption>
      )}
    </figure>
  )
}

/** Gauge-style limit bar: the fill is the current value, the black tick is the threshold, and the status is written out. */
export function LimitBar({ name, valueText, thresholdText, opText, value, threshold, op, status, headroomText, sev, scope }: {
  name: string; valueText: string; thresholdText: string; opText: string; value: number | null; threshold: number; op: string; status: LimitStatus; headroomText: string; sev?: Sev; scope?: string
}) {
  const upper = op === '<' || op === '<='
  const top = Math.max(Math.abs(threshold) * (upper ? 1.35 : 1.7), Math.abs(value ?? 0) * 1.08, 1e-9)
  const v = Math.min(Math.abs(value ?? 0) / top, 1)
  const t = Math.min(Math.abs(threshold) / top, 1)
  const tone = status === 'breach' ? 'bg-crit' : status === 'near' ? 'bg-warn' : status === 'na' ? 'bg-line-strong' : 'bg-ok'
  const word = status === 'breach' ? 'Breach' : status === 'near' ? 'Near the limit' : status === 'ok' ? 'Within the limit' : 'No data yet'
  return (
    <div className="py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-sm font-medium">{name}{scope && scope !== 'portfolio' && <span className="ml-2 text-xs font-normal text-muted">{scope}</span>}</p>
        <p className="text-sm"><span className="num">{valueText}</span> <span className="text-muted">must be {opText} <span className="num">{thresholdText}</span></span></p>
      </div>
      <div className="relative mt-2 h-2.5 rounded-sm bg-surface-2" role="meter" aria-label={`${name}: ${valueText}, limit ${opText} ${thresholdText}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)} aria-valuetext={`${valueText}. ${word}.`}>
        <div className={cn('absolute inset-y-0 left-0 rounded-sm', tone)} style={{ width: `${v * 100}%` }} />
        <div className="absolute -inset-y-1 w-0.5 bg-ink" style={{ left: `${t * 100}%` }} />
      </div>
      <p className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted">
        {status === 'breach' ? <SevBadge sev={sev ?? 'WARN'} /> : <span className={cn('font-medium', status === 'near' ? 'text-warn' : status === 'ok' ? 'text-ok' : '')}>{word}</span>}
        <span>{status === 'breach' ? `Over by ${headroomText}` : status === 'na' ? '' : `Headroom ${headroomText}`}</span>
      </p>
    </div>
  )
}
