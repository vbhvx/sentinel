import { demoModel } from '@/components/risk/demo-model'
import { RiskDashboard } from '@/components/risk/dashboard'
import { Table, Td, Th } from '@/components/ui/bits'
import { demoPortfolio } from '@/risk/demo'
import { whatIf } from '@/risk/whatif'

export const metadata = { title: 'Explore' }

const rows: Array<[string, (s: ReturnType<typeof demoPortfolio>['set']) => string]> = [
  ['Largest position (of NAV)', (s) => `${(s.maxPositionWeight * 100).toFixed(1)}%`],
  ['Top 5 weight', (s) => `${(s.top5 * 100).toFixed(1)}%`],
  ['HHI', (s) => s.hhi.toFixed(3)],
  ['Effective number of positions', (s) => s.effectiveN.toFixed(2)],
  ['Sector HHI', (s) => s.sectorHhi.toFixed(3)],
]

export default function Explore() {
  const d = demoPortfolio()
  const w = whatIf(d.holdings, d.set.cash, [{ action: 'sell_pct', symbol: 'ACME', pct: 40 }], { allowShort: false, allowNegativeCash: false })
  return (
    <>
      <section className="mx-auto max-w-[1180px] px-5 pb-8 pt-14">
        <h1 className="max-w-3xl text-4xl font-semibold tracking-tight md:text-5xl">A portfolio with a problem, measured.</h1>
        <p className="mt-4 max-w-2xl text-lg leading-relaxed text-ink-2">This demo book looks diversified: {d.set.positionCount} positions across {d.set.dims.sector.length} sectors. One position and one sector carry it, and it fell {Math.abs(d.stats.max * 100).toFixed(0)}% from its peak. Everything below is read-only and computed live by the same engine your own portfolios use. No account needed.</p>
      </section>
      <section className="mx-auto max-w-[1180px] px-5 pb-12" aria-label="Demo portfolio dashboard">
        <RiskDashboard m={demoModel()} />
      </section>
      <section className="border-t border-line" aria-labelledby="whatif">
        <div className="mx-auto grid max-w-[1180px] gap-10 px-5 py-14 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          <div>
            <h2 id="whatif" className="text-2xl font-semibold tracking-tight">What if the largest position were 40% smaller?</h2>
            <p className="mt-3 max-w-md leading-relaxed text-ink-2">The what-if tool applies hypothetical trades to a copy of the holdings and recomputes. Here: sell 40% of ACME, keep the proceeds as cash. Nothing is saved; this is a simulation, not advice.</p>
          </div>
          <div className="overflow-hidden rounded-lg border border-line bg-surface">
            <Table caption="Before and after selling 40% of ACME">
              <thead><tr><Th>Measure</Th><Th right>Before</Th><Th right>After</Th></tr></thead>
              <tbody>{rows.map(([label, f]) => <tr key={label}><Td>{label}</Td><Td right mono>{f(w.before as never)}</Td><Td right mono>{f(w.after as never)}</Td></tr>)}</tbody>
            </Table>
          </div>
        </div>
      </section>
    </>
  )
}
