import Link from 'next/link'
import { CommandPalette } from '@/components/app/palette'
import { LiveAlerts } from '@/components/app/live'
import { WorkspaceSwitcher } from '@/components/app/switcher'
import { Wordmark } from '@/components/marketing/chrome'
import { ActionForm } from '@/components/ui/form'
import { currentPath, requireViewer } from '@/server/session'
import { unreadCount } from '@/server/notifications'
import { listPortfolios } from '@/server/portfolios'
import { openAlertCount } from '@/server/alerts'
import { userPrincipal } from '@/server/principal'
import { logoutAction, resendVerificationAction } from '@/app/shared-actions'
import { atLeast } from '@/lib/plans'

export const dynamic = 'force-dynamic'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const v = await requireViewer()
  const path = await currentPath()
  const p = userPrincipal(v.user, v.ws.id, v.ws.role)
  const [portfolios, unread, open] = await Promise.all([listPortfolios(p), unreadCount(v.user.id), openAlertCount(v.ws.id)])
  const isAdmin = atLeast(v.ws.role, 'admin')
  const NAV = [
    { href: '/app', label: 'Dashboard', exact: true },
    { href: '/app/portfolios', label: 'Portfolios' },
    { href: '/app/alerts', label: 'Alerts', live: true },
    { href: '/app/classifications', label: 'Classifications' },
    { href: '/app/analytics', label: 'Analytics' },
    { href: '/app/audit', label: 'Audit log', admin: true },
    { href: '/app/inbox', label: 'Inbox' },
    { href: '/app/help', label: 'Help' },
  ]
  const items = [
    ...portfolios.map((x) => ({ label: x.name, href: `/app/portfolios/${x.id}`, hint: 'Portfolio' })),
    ...portfolios.flatMap((x) => [['exposure', 'Exposure'], ['concentration', 'Concentration'], ['drawdown', 'Drawdown'], ['limits', 'Limits'], ['holdings', 'Holdings'], ['history', 'History']].map(([s, l]) => ({ label: `${x.name}: ${l}`, href: `/app/portfolios/${x.id}/${s}`, hint: 'Portfolio page' }))),
    { label: 'Import positions', href: portfolios[0] ? `/app/portfolios/${portfolios[0].id}/import` : '/app/portfolios', hint: 'Action' },
    { label: 'Add a limit', href: portfolios[0] ? `/app/portfolios/${portfolios[0].id}/limits` : '/app/portfolios', hint: 'Action' },
    ...NAV.filter((n) => !n.admin || isAdmin).map((n) => ({ label: n.label, href: n.href, hint: 'Page' })),
    { label: 'Notifications', href: '/app/notifications', hint: 'Page' },
    { label: 'Billing', href: '/app/settings/billing', hint: 'Page' },
    { label: 'Members', href: '/app/settings/members', hint: 'Page' },
    { label: 'Security', href: '/app/settings/security', hint: 'Page' },
  ]
  const active = (n: { href: string; exact?: boolean }) => (n.exact ? path === n.href || path.startsWith(`${n.href}?`) : path === n.href || path.startsWith(`${n.href}/`) || path.startsWith(`${n.href}?`))
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[224px_minmax(0,1fr)]">
      <aside className="border-b border-line bg-surface md:sticky md:top-0 md:h-dvh md:overflow-y-auto md:border-b-0 md:border-r">
        <div className="flex items-center justify-between px-4 py-3 md:block md:px-5 md:py-5">
          <Wordmark href="/app" />
          <p className="hidden text-xs text-muted md:mt-1 md:block">Simulation; not advice.</p>
        </div>
        <nav aria-label="Main" className="flex gap-1 overflow-x-auto px-3 pb-2 md:block md:space-y-0.5 md:px-3 md:pb-0">
          {NAV.filter((n) => !n.admin || isAdmin).map((n) => (
            <Link key={n.href} href={n.href} aria-current={active(n) ? 'page' : undefined} className={`flex items-center whitespace-nowrap rounded-md px-3 py-2 text-sm hover:bg-surface-2 hover:text-ink ${active(n) ? 'bg-surface-2 font-medium text-ink' : 'text-ink-2'}`}>
              {n.label}{n.live && <LiveAlerts initialOpen={open} />}
            </Link>
          ))}
        </nav>
        <nav aria-label="Account" className="hidden px-3 pb-6 pt-6 md:block">
          <p className="px-3 pb-1 text-xs text-muted">Settings</p>
          {[['/app/settings', 'Account'], ['/app/settings/workspaces', 'Workspaces'], ['/app/settings/members', 'Members'], ['/app/settings/security', 'Security'], ['/app/settings/billing', 'Billing']].map(([h, l]) => (
            <Link key={h} href={h!} aria-current={path === h || path.startsWith(`${h}?`) ? 'page' : undefined} className={`block rounded-md px-3 py-2 text-sm hover:bg-surface-2 hover:text-ink ${path === h ? 'bg-surface-2 font-medium text-ink' : 'text-ink-2'}`}>{l}</Link>
          ))}
        </nav>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-line bg-bg/95 px-4 py-2.5 backdrop-blur md:px-8">
          <div className="flex flex-wrap items-center gap-3">
            <WorkspaceSwitcher workspaces={v.workspaces.map((w) => ({ id: w.id, name: w.name }))} current={v.ws.id} />
            <CommandPalette items={items} />
          </div>
          <div className="flex items-center gap-2">
            <Link href="/app/notifications" className="relative inline-flex h-9 items-center rounded-md border border-line-strong bg-surface px-3 text-sm hover:bg-surface-2">
              Notifications{unread > 0 && <><span className="num ml-2 rounded-full bg-accent px-1.5 text-xs text-accent-ink">{unread}</span><span className="sr-only"> unread</span></>}
            </Link>
            <details className="relative">
              <summary className="flex h-9 cursor-pointer list-none items-center rounded-md border border-line-strong bg-surface px-3 text-sm hover:bg-surface-2">{v.user.name.split(' ')[0]}</summary>
              <div className="absolute right-0 z-30 mt-1 w-56 rounded-md border border-line-strong bg-surface p-1.5 text-sm shadow-lg">
                <p className="truncate px-2.5 py-1.5 text-xs text-muted">{v.user.email} ({v.ws.role})</p>
                <Link href="/app/profile" className="block rounded px-2.5 py-1.5 hover:bg-surface-2">Profile</Link>
                <Link href="/app/settings" className="block rounded px-2.5 py-1.5 hover:bg-surface-2">Account settings</Link>
                <Link href="/app/settings/security" className="block rounded px-2.5 py-1.5 hover:bg-surface-2">Security</Link>
                <Link href="/app/help" className="block rounded px-2.5 py-1.5 hover:bg-surface-2">Help and support</Link>
                <form action={logoutAction}><button className="mt-1 block w-full rounded px-2.5 py-1.5 text-left text-crit hover:bg-surface-2">Log out</button></form>
              </div>
            </details>
          </div>
        </header>
        {!v.user.email_verified_at && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line bg-warn-soft px-4 py-2 text-sm text-warn md:px-8" role="region" aria-label="Email verification">
            <span>Verify your email to create API keys and webhooks.</span>
            <ActionForm action={resendVerificationAction} submit="Resend the link" variant="ghost" className="flex items-center gap-3 space-y-0 [&_button]:h-8" />
            <Link href="/dev/mail" className="underline">Open dev mailbox</Link>
          </div>
        )}
        <main id="main" className="mx-auto max-w-[1280px] px-4 py-6 md:px-8 md:py-8">{children}</main>
      </div>
    </div>
  )
}
