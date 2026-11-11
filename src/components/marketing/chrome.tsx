import Link from 'next/link'
import { LinkButton } from '@/components/ui/button'
import { getSession, signedInHome } from '@/server/session'

const LINKS = [['/explore', 'Explore'], ['/pricing', 'Pricing'], ['/docs', 'Docs'], ['/about', 'About'], ['/contact', 'Contact']]

export function Wordmark({ href = '/' }: { href?: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-2 text-lg font-semibold tracking-tight">
      <svg viewBox="0 0 24 24" className="size-5 text-accent" aria-hidden><path d="M12 2.5 20 6v5.6c0 4.6-3.2 8.2-8 9.9-4.8-1.7-8-5.3-8-9.9V6Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /><path d="M7.8 13.2 10.4 10.6 12.8 12.8 16.400 9" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      Sentinel
    </Link>
  )
}

export async function SiteHeader() {
  const s = await getSession().catch(() => null)
  const home = s && !s.mfaPending ? await signedInHome().catch(() => null) : null
  return (
    <header className="border-b border-line">
      <div className="mx-auto flex max-w-[1180px] items-center justify-between gap-4 px-5 py-3.5">
        <Wordmark />
        <nav aria-label="Main" className="order-3 flex w-full gap-5 overflow-x-auto text-sm md:order-none md:w-auto">
          {LINKS.map(([h, l]) => <Link key={h} href={h!} className="whitespace-nowrap py-1 text-ink-2 hover:text-ink">{l}</Link>)}
        </nav>
        <div className="flex items-center gap-2">
          {home ? <LinkButton href={home} className="h-9">Open app</LinkButton> : (
            <>
              <LinkButton href="/login" variant="ghost" className="h-9">Log in</LinkButton>
              <LinkButton href="/signup" className="h-9">Sign up</LinkButton>
            </>
          )}
        </div>
      </div>
    </header>
  )
}

export function EndCta({ text = 'Load the sample portfolio and watch ACME cross its limit.' }: { text?: string }) {
  return (
    <section className="border-t border-line bg-surface" aria-label="Get started">
      <div className="mx-auto flex max-w-[1180px] flex-wrap items-center justify-between gap-6 px-5 py-14">
        <p className="max-w-lg text-2xl font-semibold leading-snug tracking-tight">{text}</p>
        <div className="flex gap-3">
          <LinkButton href="/signup" className="h-11 px-6">Sign up</LinkButton>
          <LinkButton href="/login" variant="secondary" className="h-11 px-6">Log in</LinkButton>
        </div>
      </div>
    </section>
  )
}

export function SiteFooter() {
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex max-w-[1180px] flex-wrap justify-between gap-8 px-5 py-10 text-sm">
        <div className="max-w-sm">
          <Wordmark />
          <p className="mt-3 text-muted">Portfolio risk, measured in the open. Simulation; not advice. Every instrument is fictional, every portfolio uses virtual funds, and nothing here is connected to a broker or a market.</p>
        </div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-x-12 gap-y-2 text-ink-2">
          {[['/explore', 'Explore'], ['/pricing', 'Pricing'], ['/docs', 'Documentation'], ['/about', 'About'], ['/contact', 'Contact'], ['/login', 'Log in'], ['/signup', 'Sign up']].map(([h, l]) => <Link key={h} href={h!} className="hover:text-ink">{l}</Link>)}
        </nav>
      </div>
    </footer>
  )
}
