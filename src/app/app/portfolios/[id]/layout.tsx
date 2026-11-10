import Link from 'next/link'
import { PortfolioTabs } from '@/components/app/portfolio-tabs'
import { Badge, StatusBadge } from '@/components/ui/bits'
import { portfolioCtx } from '../_data'

export default async function PortfolioLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params
  const c = await portfolioCtx(id)
  const behind = c.newest && c.m && c.newest.as_of > c.m.as_of
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-muted"><Link href="/app/portfolios" className="hover:underline">Portfolios</Link> / {c.pf.base_currency}{c.pf.allow_short ? ', long and short' : ', long only'}{c.pf.restricted ? ', restricted' : ''}</p>
          <h1 className="mt-1 flex flex-wrap items-center gap-3 text-2xl font-semibold tracking-tight">{c.pf.name}{c.pf.archived_at && <Badge tone="warn">archived</Badge>}</h1>
        </div>
        <div className="flex items-center gap-2 text-sm text-muted">
          {c.newest ? <>Newest snapshot <span className="num text-ink">{c.newest.as_of}</span> <StatusBadge status={c.newest.status} /></> : 'No snapshots yet'}
        </div>
      </div>
      {behind && (
        <p role="status" className="mb-4 rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-sm text-warn">
          Delayed: the snapshot for {c.newest!.as_of} is {c.newest!.status === 'failed' ? `failed (${c.newest!.error ?? 'see History'})` : c.newest!.status}. These numbers are from {c.m!.as_of}.
        </p>
      )}
      <PortfolioTabs id={id} />
      <div className="mt-6">{children}</div>
    </>
  )
}
