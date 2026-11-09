import Link from 'next/link'
import { RiskDashboard } from '@/components/risk/dashboard'
import { LinkButton } from '@/components/ui/button'
import { Table, Td, Th } from '@/components/ui/bits'
import { PLANS, PLAN_ORDER, money } from '@/lib/plans'
import { demoModel } from '@/components/risk/demo-model'
import { demoPortfolio } from '@/risk/demo'
import { absWeights, effectiveN, hhi } from '@/risk/concentration'

export const metadata = { title: { absolute: 'Sentinel: portfolio risk, measured in the open' } }

const EXAMPLE = [40, 30, 20, 10]
const SNIPPET = `curl -X PUT https://api.sentinel.example/v1/portfolios/pf_01j.../snapshots/2026-06-30 \\
  -H "Authorization: Bearer snk_..." -H "content-type: application/json" \\
  -d '{ "cash": "12500.00", "net_flow": "0",
        "positions": [ { "symbol": "ACME", "quantity": "400", "price": "88.10", "currency": "USD", "sector": "Technology" } ] }'`

export default function Landing() {
  const m = demoModel()
  const d = demoPortfolio()
  const w = absWeights(EXAMPLE)
  const h = hhi(w)
  return (
    <>
      <section className="mx-auto max-w-[1180px] px-5 pb-10 pt-12 md:pt-16">
        <div className="rise max-w-3xl">
          <h1 className="text-[2.5rem] font-semibold leading-[1.05] tracking-tight md:text-6xl">See where your portfolio can hurt you.</h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-ink-2">Sentinel measures exposure, concentration and drawdown from your holdings, checks them against limits you set, and shows which positions drive every number.</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <LinkButton href="/signup" className="h-12 px-7 text-base">Sign up</LinkButton>
            <LinkButton href="/login" variant="secondary" className="h-12 px-7 text-base">Log in</LinkButton>
            <LinkButton href="/explore" variant="ghost" className="h-12 px-5 text-base">Open the demo portfolio</LinkButton>
          </div>
          <p className="mt-4 text-sm text-muted">Free plan: 2 portfolios, 500 positions, 10 limits. Simulation; not advice.</p>
        </div>
        <div className="rise rise-2 mt-10"><RiskDashboard m={m} compact /></div>
      </section>

      <section className="border-t border-line" aria-labelledby="three">
        <div className="mx-auto max-w-[1180px] px-5 py-20">
          <h2 id="three" className="max-w-2xl text-3xl font-semibold tracking-tight">Returns show what happened. These show what is exposed.</h2>
          <dl className="mt-10 divide-y divide-line border-y border-line">
            {[
              ['Exposure', `${d.set.leverage.toFixed(2)}x`, `Gross ${Math.round(d.set.gross).toLocaleString('en-US')} against a NAV of ${Math.round(d.set.nav).toLocaleString('en-US')}, split by position, sector, asset class, region, currency and long or short. In the demo book ${(d.set.dims.sector[0]!.share * 100).toFixed(0)}% of gross sits in ${d.set.dims.sector[0]!.key}.`],
              ['Concentration', `${d.set.effectiveN.toFixed(1)} of ${d.set.positionCount}`, `The demo book holds ${d.set.positionCount} positions but behaves like ${d.set.effectiveN.toFixed(1)} equal ones, because ${d.set.positions[0]!.symbol} alone is ${(d.set.maxPositionWeight * 100).toFixed(0)}% of NAV. Count says diversified; weight says otherwise.`],
              ['Drawdown', `${(d.stats.max * 100).toFixed(0)}%`, `The deepest fall from a previous peak, measured on a flow-adjusted index so a deposit never hides a loss. The demo fell from ${d.stats.peakDate} to ${d.stats.troughDate}${d.stats.recoveryDate ? '' : ' and has not recovered'}.`],
            ].map(([t, v, body]) => (
              <div key={t} className="grid gap-3 py-8 md:grid-cols-[12rem_14rem_1fr] md:items-baseline">
                <dt className="text-lg font-semibold">{t}</dt>
                <dd className="num text-4xl font-semibold tracking-tight">{v}</dd>
                <dd className="max-w-xl leading-relaxed text-ink-2">{body}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="border-t border-line bg-surface" aria-labelledby="formulas">
        <div className="mx-auto grid max-w-[1180px] gap-10 px-5 py-20 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          <div>
            <h2 id="formulas" className="text-3xl font-semibold tracking-tight">The formulas are on the page.</h2>
            <p className="mt-4 max-w-md leading-relaxed text-ink-2">No composite score, no secret weights. Each measure is a short formula with a worked example, and the same example is a test that runs on every change.</p>
            <p className="mt-4"><Link href="/docs/metrics" className="text-accent underline">Read the metric definitions</Link></p>
          </div>
          <div className="rounded-lg border border-line bg-bg p-5 text-sm">
            <pre className="num overflow-x-auto leading-7 text-ink-2" tabIndex={0}>{`weight          w_i = MV_i / NAV
absolute weight a_i = |MV_i| / gross
HHI             sum of a_i squared
effective N     1 / HHI

weights ${EXAMPLE.join(' / ')}
HHI             ${h.toFixed(2)}
effective N     ${effectiveN(h).toFixed(2)}`}</pre>
          </div>
        </div>
      </section>

      <section className="border-t border-line" aria-labelledby="limits">
        <div className="mx-auto max-w-[1180px] px-5 py-20">
          <h2 id="limits" className="max-w-2xl text-3xl font-semibold tracking-tight">A limit is a promise you can check.</h2>
          <p className="mt-4 max-w-2xl leading-relaxed text-ink-2">Write the rule once: single position weight at most 15%. Every new snapshot is checked against it. When the rule fails an alert opens with the positions that caused it; you acknowledge it with a note; it resolves on its own once the number is back inside the line, with a margin so a value sitting on the line does not flap.</p>
          <ol className="mt-10 grid gap-px overflow-hidden rounded-lg border border-line bg-line md:grid-cols-3">
            {[
              ['Open', 'ACME reaches 19.0% of NAV against the 15% limit. The alert lists ACME first and shows how far over the line it is.'],
              ['Acknowledged', 'An analyst adds the note "known earnings run-up". The alert stays visible and keeps updating while the breach lasts.'],
              ['Resolved', 'The weight falls to 14.2%, below 14.25% (the limit minus 5%). The alert closes. A later breach opens a new alert, not the old one.'],
            ].map(([t, b]) => <li key={t} className="bg-surface p-6"><p className="font-semibold">{t}</p><p className="mt-2 text-sm leading-relaxed text-ink-2">{b}</p></li>)}
          </ol>
          <p className="mt-3 text-xs text-muted">Illustration of the sample portfolio you can load after signing up.</p>
        </div>
      </section>

      <section className="border-t border-line bg-surface" aria-labelledby="drill">
        <div className="mx-auto max-w-[1180px] px-5 py-20">
          <h2 id="drill" className="max-w-2xl text-3xl font-semibold tracking-tight">Every number links to the positions behind it.</h2>
          <div className="mt-8 overflow-hidden rounded-lg border border-line bg-bg">
            <Table caption="Contributors to concentration in the demo portfolio">
              <thead><tr><Th>Position</Th><Th>Sector</Th><Th right>Weight of NAV</Th><Th right>Share of HHI</Th></tr></thead>
              <tbody>{d.set.positions.slice(0, 5).map((p) => <tr key={p.symbol}><Td className="font-medium">{p.symbol}</Td><Td className="text-ink-2">{p.sector}</Td><Td right mono>{(Math.abs(p.marketValue) / d.set.nav * 100).toFixed(1)}%</Td><Td right mono>{((p.absWeight * p.absWeight) / d.set.hhi * 100).toFixed(1)}%</Td></tr>)}</tbody>
            </Table>
          </div>
          <p className="mt-3 max-w-2xl text-sm text-muted">{d.set.positions[0]!.symbol} is {(Math.abs(d.set.positions[0]!.marketValue) / d.set.nav * 100).toFixed(0)}% of NAV and {((d.set.positions[0]!.absWeight ** 2) / d.set.hhi * 100).toFixed(0)}% of the concentration index. The treemap, the bars and the alerts all drill to this table.</p>
        </div>
      </section>

      <section className="border-t border-line" aria-labelledby="api">
        <div className="mx-auto grid max-w-[1180px] gap-10 px-5 py-20 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
          <div>
            <h2 id="api" className="text-3xl font-semibold tracking-tight">Push a snapshot a day from code.</h2>
            <p className="mt-4 leading-relaxed text-ink-2">One PUT per date, safe to repeat. Keys carry only the scopes you give them, and breach webhooks are signed so you can verify them. Docs cover the snapshot API, the signature and every error code.</p>
            <p className="mt-4"><Link href="/docs/snapshots-api" className="text-accent underline">Snapshots API</Link></p>
          </div>
          <pre className="num overflow-x-auto rounded-lg border border-line bg-surface p-5 text-[13px] leading-6 text-ink-2" tabIndex={0}>{SNIPPET}</pre>
        </div>
      </section>

      <section className="border-t border-line bg-surface" aria-labelledby="repro">
        <div className="mx-auto max-w-[1180px] px-5 py-20">
          <h2 id="repro" className="max-w-2xl text-3xl font-semibold tracking-tight">Same inputs, same numbers.</h2>
          <p className="mt-4 max-w-2xl leading-relaxed text-ink-2">Each stored metric carries the version of the formulas that produced it and a hash of everything that went in: holdings, prices, exchange rates, classifications and parameters. Recompute a snapshot and you get the same hash and the same values. Change a formula and the version changes, with the old values kept for comparison.</p>
          <pre tabIndex={0} className="num mt-6 max-w-2xl overflow-x-auto rounded-lg border border-line bg-bg p-5 text-[13px] leading-6 text-ink-2">{`model_version  risk-1.0.0
inputs_hash    9f2c41...e07b   (SHA-256 of the normalised inputs)`}</pre>
        </div>
      </section>

      <section className="border-t border-line" aria-labelledby="plans">
        <div className="mx-auto max-w-[1180px] px-5 py-20">
          <h2 id="plans" className="text-3xl font-semibold tracking-tight">Start free.</h2>
          <div className="mt-8 grid divide-y divide-line border-y border-line md:grid-cols-3 md:divide-x md:divide-y-0">
            {PLAN_ORDER.map((id) => (
              <div key={id} className="py-6 md:px-6 md:first:pl-0">
                <p className="font-semibold">{PLANS[id].name} <span className="num ml-1 font-normal text-muted">{money(PLANS[id].priceCents)}/mo</span></p>
                <p className="mt-2 text-sm text-ink-2">{PLANS[id].portfolios} portfolios, {PLANS[id].positions.toLocaleString('en-US')} positions, {PLANS[id].limits} limits.</p>
              </div>
            ))}
          </div>
          <p className="mt-4 text-sm text-muted">Billing is simulated. No money moves. <Link href="/pricing" className="text-accent underline">See pricing</Link></p>
        </div>
      </section>
    </>
  )
}
