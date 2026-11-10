import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Empty, PageHead, fmtDate } from '@/components/ui/bits'
import { listNotifications } from '@/server/notifications'
import { requireViewer } from '@/server/session'
import { cn } from '@/lib/cn'
import { markAllReadAction, markReadAction } from '@/app/shared-actions'

export const metadata = { title: 'Notifications' }
export const dynamic = 'force-dynamic'

export default async function Notifications() {
  const v = await requireViewer()
  const list = await listNotifications(v.user.id)
  const unread = list.filter((n) => !n.read_at).length
  return (
    <>
      <PageHead title="Notifications" sub="Alerts, failed snapshots, data-quality warnings and invitations. Marked read here and counted in the top bar." action={unread > 0 ? <form action={markAllReadAction}><Button variant="secondary">Mark all read</Button></form> : undefined} />
      {list.length === 0 ? <Empty title="Nothing here yet">Alerts on your portfolios, failed snapshots and invitations show up here as they happen.</Empty> : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
          {list.map((n) => (
            <li key={n.id} className={cn('flex flex-wrap items-start justify-between gap-3 p-4', !n.read_at && 'bg-accent-soft/40')}>
              <div className="min-w-0">
                <p className="text-sm font-medium">{n.href ? <Link href={n.href} className="hover:underline">{n.title}</Link> : n.title}{!n.read_at && <span className="ml-2 text-xs text-accent">new</span>}</p>
                {n.body && <p className="mt-0.5 text-sm text-ink-2">{n.body}</p>}
                <p className="mt-1 text-xs text-muted">{fmtDate(n.created_at, v.user.timezone)}</p>
              </div>
              {!n.read_at && <form action={markReadAction}><input type="hidden" name="id" value={n.id} /><button className="text-sm text-accent hover:underline">Mark read</button></form>}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
