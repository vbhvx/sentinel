import Link from 'next/link'
import { cn } from '@/lib/cn'

export interface NavPt { as_of: string; nav: number; drawdown: number }

function thin<T>(pts: T[], max = 700): T[] {
  if (pts.length <= max) return pts
  const step = pts.length / max
  const out: T[] = []
  for (let i = 0; i < max; i++) out.push(pts[Math.floor(i * step)]!)
  out.push(pts[pts.length - 1]!)
  return out
}

const fmt = (x: number) => Math.round(x).toLocaleString('en-US')

/**
 * NAV line on top, underwater area below (drawdown from the running peak of the flow-adjusted index). The window of the maximum drawdown is
 * shaded across both panels and named in the caption. A table of the numbers sits behind a disclosure so nothing depends on seeing the line.
 */
export function NavChart({ points, window, ccy = 'USD', animate = false, height = 300, title = 'NAV and drawdown' }: { points: NavPt[]; window?: { from: string; to: string } | null; ccy?: string; animate?: boolean; height?: number; title?: string }) {
  if (points.length < 2) return <p className="rounded-md border border-dashed border-line-strong p-6 text-center text-sm text-muted">A chart needs at least two snapshots on different dates.</p>
  const W = 760
  const H = height
  const top = { y0: 12, y1: Math.round(H * 0.58) }
  const bot = { y0: Math.round(H * 0.58) + 28, y1: H - 14 }
  const pts = thin(points)
  const navs = pts.map((p) => p.nav)
  const lo = Math.min(...navs)
  const hi = Math.max(...navs)
  const span = hi - lo || 1
  const dd = Math.min(...pts.map((p) => p.drawdown), -0.0001)
  const x = (i: number) => 6 + (i / (pts.length - 1)) * (W - 12)
  const yN = (v: number) => top.y1 - ((v - lo) / span) * (top.y1 - top.y0)
  const yD = (v: number) => bot.y0 + (v / dd) * (bot.y1 - bot.y0)
  const idxOf = (d: string) => Math.max(0, pts.findIndex((p) => p.as_of >= d))
  const wi = window ? { a: idxOf(window.from), b: Math.max(idxOf(window.from), pts.findLastIndex((p) => p.as_of <= window.to)) } : null
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${yN(p.nav).toFixed(1)}`).join(' ')
  const area = `M${x(0).toFixed(1)},${bot.y0} ` + pts.map((p, i) => `L${x(i).toFixed(1)},${yD(p.drawdown).toFixed(1)}`).join(' ') + ` L${x(pts.length - 1).toFixed(1)},${bot.y0} Z`
  const worst = pts.reduce((m, p, i) => (p.drawdown < pts[m]!.drawdown ? i : m), 0)
  const rows = thin(points, 60)
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${title}. NAV from ${ccy} ${fmt(points[0]!.nav)} to ${ccy} ${fmt(points[points.length - 1]!.nav)}. Deepest drawdown ${(dd * 100).toFixed(1)}%${window ? `, between ${window.from} and ${window.to}` : ''}.`}>
        {wi && <rect x={x(wi.a)} y={top.y0 - 6} width={Math.max(2, x(wi.b) - x(wi.a))} height={H - top.y0 - 4} fill="var(--crit-soft)" opacity=".75" />}
        <line x1="6" x2={W - 6} y1={top.y1} y2={top.y1} stroke="var(--line-strong)" />
        <line x1="6" x2={W - 6} y1={bot.y0} y2={bot.y0} stroke="var(--line-strong)" />
        <path d={area} fill="var(--crit)" opacity=".28" />
        <path d={line} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" pathLength={1} className={animate ? 'draw' : undefined} />
        <circle cx={x(worst)} cy={yD(pts[worst]!.drawdown)} r="3.5" fill="var(--crit)" />
        <text x={Math.min(Math.max(x(worst), 60), W - 60)} y={Math.min(yD(pts[worst]!.drawdown) + 15, H - 2)} textAnchor="middle" fontSize="11" fill="var(--crit)" className="num">{(pts[worst]!.drawdown * 100).toFixed(1)}%</text>
        <text x="8" y={top.y0 + 10} fontSize="11" fill="var(--muted)" className="num">{fmt(hi)}</text>
        <text x="8" y={top.y1 - 4} fontSize="11" fill="var(--muted)" className="num">{fmt(lo)}</text>
        <text x="8" y={bot.y0 - 6} fontSize="11" fill="var(--muted)">Underwater: how far below the previous peak</text>
        <text x="6" y={H - 2} fontSize="11" fill="var(--muted)" className="num">{pts[0]!.as_of}</text>
        <text x={W - 6} y={H - 2} fontSize="11" fill="var(--muted)" textAnchor="end" className="num">{pts[pts.length - 1]!.as_of}</text>
      </svg>
      <figcaption className="mt-1 text-xs text-muted">
        {window ? <><span className="inline-block size-2.5 rounded-sm bg-crit-soft align-middle outline outline-1 outline-crit" aria-hidden /> Shaded: the maximum-drawdown window, {window.from} to {window.to}. </> : null}
        Drawdown is measured on the flow-adjusted index, so deposits and withdrawals do not count as gains or losses.
      </figcaption>
      <details className="mt-2 text-xs">
        <summary className="cursor-pointer text-muted">Show the numbers</summary>
        <div className="mt-2 max-h-56 overflow-auto" tabIndex={0} role="region" aria-label="Table view">
          <table className="num w-full"><caption className="sr-only">{title}</caption>
            <thead><tr className="text-left text-muted"><th scope="col" className="font-medium">Date</th><th scope="col" className="text-right font-medium">NAV ({ccy})</th><th scope="col" className="text-right font-medium">Drawdown</th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.as_of} className="border-t border-line"><th scope="row" className="text-left font-normal">{r.as_of}</th><td className="text-right">{fmt(r.nav)}</td><td className="text-right">{(r.drawdown * 100).toFixed(2)}%</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </figure>
  )
}

export interface TrendPt { as_of: string; value: number }

/** A single metric over time, with the same window highlighting and a table behind a disclosure. */
export function TrendChart({ title, points, fmtValue, window, height = 150 }: { title: string; points: TrendPt[]; fmtValue: (v: number) => string; window?: { from: string; to: string } | null; height?: number }) {
  if (points.length < 2) return (
    <figure className="rounded-lg border border-line bg-surface p-4">
      <figcaption className="text-sm font-medium">{title}</figcaption>
      <p className="py-6 text-center text-sm text-muted">{points.length ? `Only one point so far: ${fmtValue(points[0]!.value)} on ${points[0]!.as_of}.` : 'No data in this window.'}</p>
    </figure>
  )
  const W = 560
  const pts = thin(points, 500)
  const vs = pts.map((p) => p.value)
  const lo = Math.min(...vs)
  const hi = Math.max(...vs)
  const pad = (hi - lo || Math.abs(hi) || 1) * 0.1
  const x = (i: number) => 4 + (i / (pts.length - 1)) * (W - 8)
  const y = (v: number) => height - 8 - ((v - (lo - pad)) / (hi - lo + 2 * pad)) * (height - 16)
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ')
  const a = window ? Math.max(0, pts.findIndex((p) => p.as_of >= window.from)) : -1
  const b = window ? Math.max(a, pts.findLastIndex((p) => p.as_of <= window.to)) : -1
  const last = pts[pts.length - 1]!
  return (
    <figure className="rounded-lg border border-line bg-surface p-4">
      <figcaption className="flex items-baseline justify-between gap-3 text-sm"><span className="font-medium">{title}</span><span className="num text-xs text-muted">latest {fmtValue(last.value)}</span></figcaption>
      <svg viewBox={`0 0 ${W} ${height}`} className="mt-2 h-auto w-full" role="img" aria-label={`${title} from ${fmtValue(pts[0]!.value)} to ${fmtValue(last.value)}; low ${fmtValue(lo)}, high ${fmtValue(hi)}.`}>
        {window && a >= 0 && <rect x={x(a)} y="0" width={Math.max(2, x(b) - x(a))} height={height} fill="var(--crit-soft)" opacity=".75" />}
        <path d={d} fill="none" stroke="var(--accent)" strokeWidth="1.8" strokeLinejoin="round" />
        <text x="4" y="12" fontSize="10.5" fill="var(--muted)" className="num">{fmtValue(hi)}</text>
        <text x="4" y={height - 2} fontSize="10.5" fill="var(--muted)" className="num">{fmtValue(lo)}</text>
      </svg>
      <p className="mt-1 flex justify-between text-xs text-muted"><span className="num">{pts[0]!.as_of}</span><span className="num">{last.as_of}</span></p>
      <details className="mt-2 text-xs">
        <summary className="cursor-pointer text-muted">Show the numbers</summary>
        <div className="mt-2 max-h-44 overflow-auto" tabIndex={0} role="region" aria-label="Table view"><table className="num w-full"><caption className="sr-only">{title}</caption><thead><tr className="text-left text-muted"><th scope="col" className="font-medium">Date</th><th scope="col" className="text-right font-medium">Value</th></tr></thead>
          <tbody>{thin(points, 60).map((r) => <tr key={r.as_of} className="border-t border-line"><th scope="row" className="text-left font-normal">{r.as_of}</th><td className="text-right">{fmtValue(r.value)}</td></tr>)}</tbody></table></div>
      </details>
    </figure>
  )
}

const WINDOWS = [['1m', '1M'], ['3m', '3M'], ['1y', '1Y'], ['all', 'All']] as const
export function WindowTabs({ base, current, extra = '' }: { base: string; current: string; extra?: string }) {
  return (
    <nav aria-label="Time window" className="inline-flex rounded-md border border-line-strong bg-surface p-0.5 text-sm">
      {WINDOWS.map(([k, l]) => (
        <Link key={k} href={`${base}?w=${k}${extra}`} aria-current={current === k ? 'true' : undefined} className={cn('rounded px-3 py-1', current === k ? 'bg-accent text-accent-ink' : 'text-ink-2 hover:bg-surface-2')}>{l}</Link>
      ))}
    </nav>
  )
}

export function MetricCard({ label, value, sub, tone, href }: { label: string; value: string; sub?: string; tone?: 'ok' | 'warn' | 'crit'; href?: string }) {
  const body = (
    <>
      <p className="text-xs text-muted">{label}</p>
      <p className={cn('num mt-1 text-2xl font-semibold tracking-tight', tone === 'crit' && 'text-crit', tone === 'warn' && 'text-warn')}>{value}</p>
      {sub && <p className="mt-1 text-xs text-ink-2">{sub}</p>}
    </>
  )
  const cls = 'block rounded-lg border border-line bg-surface p-4'
  return href ? <Link href={href} className={cn(cls, 'hover:bg-surface-2')}>{body}</Link> : <div className={cls}>{body}</div>
}
