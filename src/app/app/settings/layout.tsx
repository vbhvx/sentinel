import Link from 'next/link'
import { PageHead } from '@/components/ui/bits'

const TABS = [
  ['/app/settings', 'Account'],
  ['/app/settings/workspaces', 'Workspaces'],
  ['/app/settings/members', 'Members'],
  ['/app/settings/security', 'Security'],
  ['/app/settings/billing', 'Billing'],
]

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <PageHead title="Settings" />
      <nav aria-label="Settings sections" className="mb-6 flex gap-1 overflow-x-auto border-b border-line">
        {TABS.map(([h, l]) => <Link key={h} href={h!} className="whitespace-nowrap border-b-2 border-transparent px-3 py-2 text-sm text-ink-2 hover:text-ink">{l}</Link>)}
      </nav>
      {children}
    </>
  )
}
