import { LinkButton } from '@/components/ui/button'
import { PLANS, PLAN_ORDER, money } from '@/lib/plans'

export const metadata = { title: 'Pricing' }

export default function Pricing() {
  return (
    <>
      <section className="mx-auto max-w-[1180px] px-5 pb-8 pt-14">
        <h1 className="max-w-2xl text-4xl font-semibold tracking-tight md:text-5xl">Pay for portfolios, positions and limits.</h1>
        <p className="mt-4 max-w-xl text-lg leading-relaxed text-ink-2">Every plan has the same formulas, the same alerts, the same API and the same webhooks. Plans differ in how many portfolios you watch, how many positions they hold and how many limits you set.</p>
      </section>
      <section className="mx-auto max-w-[1180px] px-5 pb-16" aria-label="Plans">
        <div className="grid divide-y divide-line border-y border-line md:grid-cols-3 md:divide-x md:divide-y-0">
          {PLAN_ORDER.map((id) => {
            const p = PLANS[id]
            return (
              <div key={id} className="flex flex-col py-8 md:px-8 md:first:pl-0 md:last:pr-0">
                <h2 className="text-xl font-semibold">{p.name}</h2>
                <p className="num mt-2 text-3xl font-semibold tracking-tight">{money(p.priceCents)}<span className="text-base font-normal text-muted"> a month</span></p>
                <p className="mt-3 text-sm text-ink-2">{p.blurb}</p>
                <ul className="mt-5 flex-1 space-y-2 text-sm text-ink-2">{p.features.map((f) => <li key={f}>{f}</li>)}</ul>
                <div className="mt-6"><LinkButton href={`/signup?plan=${id}`} variant={id === 'pro' ? 'primary' : 'secondary'} className="w-full">{id === 'free' ? 'Start free' : `Choose ${p.name}`}</LinkButton></div>
              </div>
            )
          })}
        </div>
        <div className="mt-10 grid gap-8 text-sm text-ink-2 md:grid-cols-2">
          <div><h2 className="mb-2 font-medium text-ink">What counts as a position</h2><p>One row in a snapshot. The plan cap applies to the latest snapshot of each portfolio, added up across the workspace, so history does not use it up. Free: 500. Pro: 5,000. Team: 25,000.</p></div>
          <div><h2 className="mb-2 font-medium text-ink">History is kept by plan</h2><p>Free keeps one year of snapshots and metrics, Pro and Team keep five. Alert history is kept for two years and the audit log for 400 days.</p></div>
          <div><h2 className="mb-2 font-medium text-ink">The billing is simulated</h2><p>Choosing a paid plan creates an invoice record and uses a test card (4242 4242 4242 4242). No money moves, no card number is stored and nothing is sent to a payment company. You can upgrade, switch down at period end, and cancel or resume.</p></div>
          <div><h2 className="mb-2 font-medium text-ink">Nothing here is advice</h2><p>Sentinel measures historical, simplified risk on virtual portfolios of fictional instruments. It does not recommend, trade or connect to a broker.</p></div>
        </div>
      </section>
    </>
  )
}
