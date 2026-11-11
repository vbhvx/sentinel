'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'

const TABS = [['', 'Risk'], ['/exposure', 'Exposure'], ['/concentration', 'Concentration'], ['/drawdown', 'Drawdown'], ['/limits', 'Limits'], ['/holdings', 'Holdings'], ['/history', 'History'], ['/import', 'Import'], ['/settings', 'Settings']] as const

export function PortfolioTabs({ id }: { id: string }) {
  const path = usePathname()
  const base = `/app/portfolios/${id}`
  return (
    <nav aria-label="Portfolio sections" className="flex gap-1 overflow-x-auto border-b border-line">
      {TABS.map(([s, l]) => {
        const href = `${base}${s}`
        const on = s === '' ? path === base : path === href || path.startsWith(`${href}/`)
        return <Link key={s} href={href} aria-current={on ? 'page' : undefined} className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm ${on ? 'border-accent font-medium text-ink' : 'border-transparent text-ink-2 hover:text-ink'}`}>{l}</Link>
      })}
    </nav>
  )
}
