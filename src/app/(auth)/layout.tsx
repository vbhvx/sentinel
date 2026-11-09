import { Wordmark } from '@/components/marketing/chrome'

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <main id="main" className="flex flex-col px-6 py-8 sm:px-12">
        <Wordmark />
        <div className="mx-auto my-auto w-full max-w-sm py-10">{children}</div>
        <p className="text-xs text-muted">Simulation; not advice. Fictional instruments and virtual funds.</p>
      </main>
      <aside className="hidden border-l border-line bg-surface lg:flex lg:flex-col lg:justify-center lg:px-14" aria-hidden>
        <p className="max-w-md text-2xl font-semibold leading-snug tracking-tight">One position at 19% of NAV, against a limit of 15%. The alert names it.</p>
        <pre className="num mt-8 max-w-md overflow-hidden rounded-lg border border-line bg-bg p-5 text-[13px] leading-6 text-ink-2">{`WARN   single position weight <= 15.0%
       now 19.0%   over by 4.0 pts
       contributors  ACME 19.0%
                     NIMBUS 9.7%
OPEN -> ACKNOWLEDGED  "known earnings run-up"`}</pre>
      </aside>
    </div>
  )
}
