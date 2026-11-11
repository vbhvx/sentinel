import Link from 'next/link'
import { squarify } from '@/risk/treemap'
import { cn } from '@/lib/cn'

export interface TreeTile { key: string; label: string; value: number; weight: number; sub?: string; href?: string; flag?: string }

const W = 100
const H = 56

/**
 * Exposure treemap: area is gross market value, the share of NAV is printed in each tile. A tile that breaks a limit carries its own word
 * ("over limit"), not just an outline. Under 640 px the treemap is replaced by a ranked list (the same data), and a table is one click away.
 */
export function ExposureTreemap({ tiles, title, valueLabel = 'Weight of NAV', ccy = 'USD' }: { tiles: TreeTile[]; title: string; valueLabel?: string; ccy?: string }) {
  const rects = squarify(tiles.map((t) => ({ ...t, value: Math.abs(t.value) })), W, H)
  const max = Math.max(...tiles.map((t) => Math.abs(t.weight)), 0.0001)
  return (
    <figure aria-label={title}>
      <div className="relative hidden w-full overflow-hidden rounded-md border border-line sm:block" style={{ aspectRatio: `${W} / ${H}` }} role="group" aria-label={`${title}: ${tiles.slice(0, 5).map((t) => `${t.label} ${(t.weight * 100).toFixed(1)}%`).join(', ')}${tiles.length > 5 ? ' and more' : ''}`}>
        {rects.map((r) => {
          const t = r.item
          const rel = Math.abs(t.weight) / max
          const big = r.w > 9 && r.h > 11
          const dark = rel > 0.5
          const inner = (
            <>
              {big ? (
                <>
                  <span className="block truncate text-[13px] font-semibold leading-tight">{t.label}</span>
                  <span className="num block text-xs leading-tight opacity-90">{(t.weight * 100).toFixed(1)}%</span>
                  {t.flag && r.h > 18 && <span className="mt-1 block text-[11px] font-medium leading-tight">{t.flag}</span>}
                </>
              ) : <span className="sr-only">{t.label} {(t.weight * 100).toFixed(1)}%</span>}
            </>
          )
          const style: React.CSSProperties = {
            left: `${(r.x / W) * 100}%`, top: `${(r.y / H) * 100}%`, width: `${(r.w / W) * 100}%`, height: `${(r.h / H) * 100}%`,
            background: `color-mix(in srgb, var(--accent) ${14 + 76 * rel}%, var(--surface))`, color: dark ? 'var(--accent-ink)' : 'var(--ink)',
          }
          const cls = cn('absolute overflow-hidden border border-surface p-1.5', t.flag && 'outline outline-2 -outline-offset-2 outline-[var(--crit)]')
          return t.href ? <Link key={t.key} href={t.href} className={cls} style={style} title={`${t.label}: ${(t.weight * 100).toFixed(1)}% of NAV`}>{inner}</Link> : <div key={t.key} className={cls} style={style} title={`${t.label}: ${(t.weight * 100).toFixed(1)}% of NAV`}>{inner}</div>
        })}
      </div>
      <ol className="space-y-1.5 sm:hidden" aria-label={`${title}, ranked`}>
        {tiles.slice(0, 12).map((t) => (
          <li key={t.key} className="text-sm">
            <div className="flex justify-between gap-3"><span className="truncate font-medium">{t.href ? <Link href={t.href} className="hover:underline">{t.label}</Link> : t.label}{t.flag && <span className="ml-2 text-xs font-normal text-crit">{t.flag}</span>}</span><span className="num">{(t.weight * 100).toFixed(1)}%</span></div>
            <div className="mt-1 h-1.5 rounded-full bg-surface-2"><div className="h-full rounded-full bg-accent" style={{ width: `${(Math.abs(t.weight) / max) * 100}%` }} /></div>
          </li>
        ))}
      </ol>
      <details className="mt-2 text-xs">
        <summary className="cursor-pointer text-muted">Show as a table</summary>
        <div className="mt-2 max-h-64 overflow-auto" tabIndex={0} role="region" aria-label={`${title}, table`}>
          <table className="w-full">
            <caption className="sr-only">{title}</caption>
            <thead><tr className="text-left text-muted"><th scope="col" className="py-1 font-medium">Name</th><th scope="col" className="py-1 text-right font-medium">Market value ({ccy})</th><th scope="col" className="py-1 text-right font-medium">{valueLabel}</th></tr></thead>
            <tbody>{tiles.map((t) => <tr key={t.key} className="border-t border-line"><th scope="row" className="py-1 text-left font-normal">{t.label}{t.sub ? <span className="text-muted"> ({t.sub})</span> : null}</th><td className="num py-1 text-right">{Math.round(t.value).toLocaleString('en-US')}</td><td className="num py-1 text-right">{(t.weight * 100).toFixed(2)}%</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </figure>
  )
}
