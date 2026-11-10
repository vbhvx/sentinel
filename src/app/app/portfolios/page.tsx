import Link from 'next/link'
import { ActionForm, Check, Field, Input, Select } from '@/components/ui/form'
import { Empty, Meter, PageHead, Panel, SevBadge, Table, Td, Th, fmtDate, fmtMoney } from '@/components/ui/bits'
import { portfolioSummaries } from '@/server/analysis'
import { usage } from '@/server/billing'
import { listPortfolios } from '@/server/portfolios'
import { userPrincipal, can } from '@/server/principal'
import { requireViewer } from '@/server/session'
import { PLANS } from '@/lib/plans'
import { createPortfolioAction } from './actions'

export const metadata = { title: 'Portfolios' }

export default async function Portfolios() {
  const v = await requireViewer()
  const p = userPrincipal(v.user, v.ws.id, v.ws.role)
  const [list, archived, u] = await Promise.all([listPortfolios(p), listPortfolios(p, { archived: true }), usage(v.ws.id)])
  const rows = await portfolioSummaries(v.ws.id, list.map((x) => x.id))
  const plan = PLANS[v.ws.plan]
  const edit = can(p, 'edit')
  return (
    <>
      <PageHead title="Portfolios" sub="Each portfolio has its own snapshots, limits and alerts. Only members of this workspace can see them." />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          {rows.length === 0 ? <Empty title="No portfolios yet">Create one on the right, then import positions or load the sample.</Empty> : (
            <Panel className="[&>div]:p-0">
              <Table caption="Portfolios">
                <thead><tr><Th>Name</Th><Th right>NAV</Th><Th>As of</Th><Th>Worst alert</Th><Th right>Open</Th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <Td><Link href={`/app/portfolios/${r.id}`} className="font-medium text-accent hover:underline">{r.name}</Link></Td>
                      <Td right mono>{r.nav === null ? 'no data' : fmtMoney(r.nav, r.base_currency)}</Td>
                      <Td className="text-muted">{r.as_of ? fmtDate(r.as_of) : 'no snapshot'}</Td>
                      <Td>{r.open_alerts ? <SevBadge sev={r.worst} /> : <SevBadge sev={null} />}</Td>
                      <Td right mono>{r.open_alerts}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Panel>
          )}
          {archived.length > 0 && (
            <Panel title="Archived">
              <ul className="divide-y divide-line text-sm">{archived.map((a) => <li key={a.id} className="flex justify-between py-2"><Link href={`/app/portfolios/${a.id}/settings`} className="hover:underline">{a.name}</Link><span className="text-muted">archived {fmtDate(a.archived_at!)}</span></li>)}</ul>
            </Panel>
          )}
        </div>
        <div className="space-y-6">
          <Panel title="Plan usage">
            <div className="space-y-4">
              <Meter label="Portfolios" used={u.portfolios} limit={plan.portfolios} />
              <Meter label="Positions" used={u.positions} limit={plan.positions} />
              <Meter label="Limits" used={u.limits} limit={plan.limits} />
            </div>
          </Panel>
          {edit ? (
            <Panel title="New portfolio">
              <ActionForm action={createPortfolioAction} submit="Create and import positions" keep>
                <Field label="Name" htmlFor="pf-name"><Input id="pf-name" name="name" required maxLength={80} placeholder="Long-term holdings" /></Field>
                <Field label="Reporting currency" htmlFor="pf-ccy"><Select id="pf-ccy" name="currency" defaultValue="USD"><option>USD</option><option>EUR</option><option>GBP</option></Select></Field>
                <Check name="allow_short" label="Allow short positions (negative quantities)" />
              </ActionForm>
            </Panel>
          ) : <p className="text-sm text-muted">Your role ({v.ws.role}) reads portfolios but does not create them.</p>}
        </div>
      </div>
    </>
  )
}
