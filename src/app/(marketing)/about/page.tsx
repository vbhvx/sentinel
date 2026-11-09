export const metadata = { title: 'About' }

const PRINCIPLES: [string, string][] = [
  ['Formulas are on the page.', 'Weights, HHI, effective N, drawdown and historical VaR are short formulas with worked numbers. Each worked example is also a test fixture, so the page and the code cannot drift apart.'],
  ['Metrics are reproducible.', 'Every stored metric carries the version of the formulas and a hash of its inputs. Recompute a snapshot and you get the same hash and the same values. Change a formula and the version changes; old values stay for comparison.'],
  ['Every number has contributors.', 'A concentration figure is never just a figure. It links to the positions that make it, ranked, so the answer to "why is this high" is one click away.'],
  ['Deposits are not returns.', 'Drawdown runs on a time-weighted index with external cash flows removed. Adding money to a falling portfolio does not hide the fall.'],
  ['Missing data is said out loud.', 'A position without a price today uses the last known price for a few days and is flagged. Beyond that it is left out, and the coverage percentage tells you how much of the book the numbers describe.'],
  ['It is a simulation.', 'Fictional instruments, virtual funds, simulated billing, simulated e-mail. It measures; it does not advise, trade or connect to any broker. The measures are historical and simplified, and do not agree with any commercial risk system.'],
]

export default function About() {
  return (
    <section className="mx-auto max-w-[1180px] px-5 pb-20 pt-14">
      <h1 className="max-w-3xl text-4xl font-semibold tracking-tight md:text-5xl">Risk tools that show their working.</h1>
      <p className="mt-5 max-w-2xl text-lg leading-relaxed text-ink-2">Sentinel is a portfolio risk engine for people who want to see where capital is exposed, how concentrated it is, and how far it has fallen, without trusting a score they cannot inspect.</p>
      <dl className="mt-14 grid gap-x-16 gap-y-10 md:grid-cols-2">
        {PRINCIPLES.map(([t, d]) => <div key={t} className="border-t border-line-strong pt-4"><dt className="font-semibold">{t}</dt><dd className="mt-2 leading-relaxed text-ink-2">{d}</dd></div>)}
      </dl>
      <h2 className="mt-16 text-2xl font-semibold tracking-tight">Who it is for</h2>
      <p className="mt-3 max-w-2xl leading-relaxed text-ink-2">Investors who want to understand their concentration and drawdown. Students learning what the measures mean, with formulas they can check by hand. Developers who push holdings through an API and want a webhook when a limit breaks. Workspace admins who set limits and decide who may change them.</p>
    </section>
  )
}
