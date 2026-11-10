import Link from 'next/link'
import { Empty, PageHead, Panel, SevBadge, StatusBadge, fmtDate } from '@/components/ui/bits'
import { listAlerts } from '@/server/alerts'
import { userPrincipal } from '@/server/principal'
import { requireViewer } from '@/server/session'
import { cn } from '@/lib/cn'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Alerts' }

const TABS: [string, string, string[] | undefined][] = [['live', 'Open and acknowledged', ['open', 'acknowledged']], ['open', 'Open', ['open']], ['acknowledged', 'Acknowledged', ['acknowledged']], ['resolved', 'Resolved', ['resolved']], ['all', 'All', undefined]]

export default async function Alerts({ searchParams }: { searchParams: Promise<{ s?: string; cursor?: string }> }) {
  const sp = await searchParams
  const v = await requireViewer()
  const p = userPrincipal(v.user, v.ws.id, v.ws.role)
  const tab = TABS.find((t) => t[0] === sp.s) ?? TABS[0]!
  const r = await listAlerts(p, { status: tab[2], cursor: sp.cursor, limit: 25 })
  return (
    <>
      <PageHead title="Alerts" sub="A breach moves OPEN, then ACKNOWLEDGED, then RESOLVED. A breach after RESOLVED opens a new alert." />
      <nav aria-label="Filter by status" className="mb-4 flex flex-wrap gap-1 text-sm">
        {TABS.map(([k, l]) => <Link key={k} href={`/app/alerts?s=${k}`} aria-current={tab[0] === k ? 'true' : undefined} className={cn('rounded-md border px-3 py-1.5', tab[0] === k ? 'border-accent bg-accent text-accent-ink' : 'border-line-strong bg-surface text-ink-2 hover:bg-surface-2')}>{l}</Link>)}
      </nav>
      {r.items.length === 0 ? <Empty title="No alerts here">Limits are evaluated on every new snapshot. Add a limit on a portfolio, then push a snapshot that breaks it.</Empty> : (
        <Panel className="[&>div]:p-0">
          <ul className="divide-y divide-line">
            {r.items.map((a) => (
              <li key={a.id}>
                <Link href={`/app/alerts/${a.id}`} className="grid gap-2 px-4 py-3.5 hover:bg-surface-2 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{a.title}</span>
                    <span className="text-xs text-muted">{a.portfolio_name}, as of {a.as_of ? fmtDate(a.as_of) : 'n/a'}, opened {fmtDate(a.first_breached_at, v.user.timezone)}{a.kind !== 'LIMIT' ? `, ${a.kind === 'DATA_QUALITY' ? 'data quality' : 'stale data'}` : ''}</span>
                  </span>
                  <span className="flex items-center gap-2"><SevBadge sev={a.severity} /><StatusBadge status={a.status} />{a.escalated && <span className="text-xs text-crit">escalated</span>}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {r.next_cursor && <p className="mt-4 text-sm"><Link href={`/app/alerts?s=${tab[0]}&cursor=${r.next_cursor}`} className="text-accent underline">Older alerts</Link></p>}
    </>
  )
}
