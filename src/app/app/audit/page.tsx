import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Empty, PageHead, Panel, Table, Td, Th, fmtDate } from '@/components/ui/bits'
import { searchAudit, verifyAuditChain } from '@/server/audit'
import { requireViewer } from '@/server/session'
import { atLeast } from '@/lib/plans'

export const metadata = { title: 'Audit log' }
export const dynamic = 'force-dynamic'

export default async function Audit({ searchParams }: { searchParams: Promise<{ q?: string; before?: string; verify?: string }> }) {
  const v = await requireViewer()
  if (!atLeast(v.ws.role, 'admin')) redirect('/app')
  const sp = await searchParams
  const before = sp.before && /^\d{1,15}$/.test(sp.before) ? Number(sp.before) : undefined
  const rows = await searchAudit(v.ws.id, { q: sp.q, before, limit: 50 })
  const chain = sp.verify ? await verifyAuditChain(v.ws.id) : null
  return (
    <>
      <PageHead title="Audit log" sub="Who did what in this workspace. Rows are append-only and hash-chained, so editing one breaks the chain." />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <form className="flex items-end gap-2" role="search">
          <label className="text-xs text-muted">Search<input name="q" defaultValue={sp.q} placeholder="limit.update, api_key, alert" className="mt-1 block h-10 w-64 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink" /></label>
          <Button variant="secondary">Search</Button>
        </form>
        <Link href={`/app/audit?verify=1${sp.q ? `&q=${encodeURIComponent(sp.q)}` : ''}`} className="text-sm text-accent hover:underline">Verify the chain</Link>
        <details className="relative"><summary className="cursor-pointer text-sm text-accent">Download CSV</summary>
          <form method="post" action="/app/export" className="absolute z-10 mt-1 w-64 space-y-2 rounded border border-line-strong bg-surface p-3 shadow-lg">
            <input type="hidden" name="kind" value="audit" /><input type="hidden" name="q" value={sp.q ?? ''} />
            <label className="block text-xs text-muted">Your password again<input name="password" type="password" autoComplete="current-password" required className="mt-1 block h-9 w-full rounded-md border border-line-strong bg-bg px-2 text-sm text-ink" /></label>
            <button className="h-9 rounded-md border border-line-strong px-3 text-sm hover:bg-surface-2">Export</button>
          </form></details>
      </div>
      {chain && <p role="status" className={`mb-4 rounded border p-3 text-sm ${chain.ok ? 'border-ok/40 bg-ok-soft' : 'border-crit/40 bg-crit-soft text-crit'}`}>{chain.ok ? `Chain intact: ${chain.rows} rows verified.` : `Chain broken at row ${chain.brokenAt}.`}</p>}
      {rows.length === 0 ? <Empty title="No matching entries" /> : (
        <Panel className="[&>div]:p-0">
          <Table caption="Audit log">
            <thead><tr><Th>When</Th><Th>Actor</Th><Th>Action</Th><Th>Target</Th><Th>Details</Th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <Td className="whitespace-nowrap text-muted">{fmtDate(r.created_at, v.user.timezone)}</Td>
                  <Td>{r.actor_label}</Td><Td mono>{r.action}</Td><Td mono className="max-w-48 truncate">{r.target}</Td>
                  <Td className="max-w-72 truncate text-xs text-muted" >{Object.keys(r.metadata).length ? JSON.stringify(r.metadata) : ''}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Panel>
      )}
      {rows.length === 50 && <p className="mt-4"><Link href={`/app/audit?before=${rows[rows.length - 1]!.id}${sp.q ? `&q=${encodeURIComponent(sp.q)}` : ''}`} className="text-sm text-accent hover:underline">Older entries</Link></p>}
    </>
  )
}
