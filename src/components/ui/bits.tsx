import { cn } from '@/lib/cn'

export function Panel({ title, action, children, className, id }: { title?: string; action?: React.ReactNode; children: React.ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={cn('rounded-lg border border-line bg-surface', className)}>
      {(title || action) && (
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          {title && <h2 className="text-sm font-semibold tracking-tight">{title}</h2>}
          {action}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  )
}

type Tone = 'neutral' | 'ok' | 'crit' | 'warn' | 'info' | 'accent'
const TONES: Record<Tone, string> = { neutral: 'bg-surface-2 text-ink-2', ok: 'bg-ok-soft text-ok', crit: 'bg-crit-soft text-crit', warn: 'bg-warn-soft text-warn', info: 'bg-info-soft text-info', accent: 'bg-accent-soft text-accent' }

export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: React.ReactNode }) {
  return <span className={cn('inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium', TONES[tone])}>{children}</span>
}

export type Sev = 'INFO' | 'WARN' | 'CRITICAL'
const SEV: Record<Sev, { tone: Tone; label: string; icon: React.ReactNode }> = {
  INFO: { tone: 'info', label: 'Info', icon: <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M8 7.2v4M8 4.8v.1" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg> },
  WARN: { tone: 'warn', label: 'Warning', icon: <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden><path d="M8 2.2 14.4 13.4H1.6Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /><path d="M8 6.6v3.2M8 11.5v.1" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg> },
  CRITICAL: { tone: 'crit', label: 'Critical', icon: <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden><path d="M5.2 1.8h5.6l3.4 3.4v5.6l-3.4 3.4H5.2L1.8 10.8V5.2Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" /><path d="M5.6 5.6l4.8 4.8M10.4 5.6l-4.8 4.8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg> },
}

/** Severity is an icon plus a word plus a colour, never colour alone. */
export function SevBadge({ sev }: { sev: Sev | null | undefined }) {
  if (!sev) return <span className="inline-flex items-center gap-1 rounded bg-ok-soft px-1.5 py-0.5 text-xs font-medium text-ok"><svg viewBox="0 0 16 16" className="size-3.5" aria-hidden><path d="M3 8.4 6.5 12 13 4.6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>Clear</span>
  const s = SEV[sev]
  return <span className={cn('inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium', TONES[s.tone])}>{s.icon}{s.label}</span>
}

export function StatusBadge({ status }: { status: string }) {
  const tone: Tone = status === 'OPEN' ? 'crit' : status === 'ACKNOWLEDGED' ? 'warn' : status === 'RESOLVED' || status === 'ready' ? 'ok' : status === 'failed' ? 'crit' : status === 'stale' || status === 'computing' ? 'warn' : 'neutral'
  return <Badge tone={tone}>{status}</Badge>
}

export function Meter({ label, used, limit, unit = '' }: { label: string; used: number; limit: number; unit?: string }) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0
  const tone = pct >= 100 ? 'bg-crit' : pct >= 80 ? 'bg-warn' : 'bg-accent'
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm">
        <span className="text-ink-2">{label}</span>
        <span className="num text-ink">{used.toLocaleString('en-US')} / {limit.toLocaleString('en-US')}{unit}</span>
      </div>
      <div className="mt-1.5 h-1.5 rounded-full bg-surface-2" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used}>
        <div className={cn('h-full rounded-full', tone)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

export function Table({ children, caption }: { children: React.ReactNode; caption?: string }) {
  return (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={caption ?? 'Table'}>
      <table className="w-full text-sm">
        {caption && <caption className="sr-only">{caption}</caption>}
        {children}
      </table>
    </div>
  )
}
export const Th = ({ children, right, className }: { children?: React.ReactNode; right?: boolean; className?: string }) => (
  <th scope="col" className={cn('px-3 py-2 text-xs font-medium text-muted', right ? 'text-right' : 'text-left', className)}>{children}</th>
)
export const Td = ({ children, right, mono, className }: { children?: React.ReactNode; right?: boolean; mono?: boolean; className?: string }) => (
  <td className={cn('px-3 py-2 border-t border-line align-middle', right && 'text-right', mono && 'num', className)}>{children}</td>
)

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-line-strong px-6 py-10 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 text-sm text-muted">{children}</div>}
    </div>
  )
}

export function PageHead({ title, sub, action }: { title: string; sub?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {sub && <p className="mt-1 max-w-prose text-sm text-muted">{sub}</p>}
      </div>
      {action}
    </div>
  )
}

export function fmtDate(d: Date | string, tz = 'UTC'): string {
  const v = typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T12:00:00Z`) : new Date(d)
  return /^\d{4}-\d{2}-\d{2}$/.test(String(d)) ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' }).format(v) : new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: tz }).format(v)
}

export const fmtMoney = (x: number, ccy = 'USD'): string => `${ccy} ${Math.round(x).toLocaleString('en-US')}`
export const pct = (x: number | null | undefined, dp = 1): string => (x === null || x === undefined ? 'n/a' : `${(x * 100).toFixed(dp)}%`)
