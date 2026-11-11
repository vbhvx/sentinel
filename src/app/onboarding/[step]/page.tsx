import { notFound, redirect } from 'next/navigation'
import Link from 'next/link'
import { Checklist } from '@/components/app/checklist'
import { Button } from '@/components/ui/button'
import { ActionForm, Check, Field, Input, Select, Textarea } from '@/components/ui/form'
import { LIMIT_TEMPLATES } from '@/server/limits'
import { listPortfolios } from '@/server/portfolios'
import { userPrincipal } from '@/server/principal'
import { requireViewer, signedInHome } from '@/server/session'
import { checklist } from '@/server/stats'
import { cn } from '@/lib/cn'
import { finishOnboardingAction, step1Action, step2Action, step3Action } from '../actions'
import { logoutAction } from '@/app/shared-actions'

export const metadata = { title: 'Set up' }
export const dynamic = 'force-dynamic'

const STEPS = ['Profile', 'Preferences', 'First portfolio', 'Launch checklist']

export default async function OnboardingPage({ params }: { params: Promise<{ step: string }> }) {
  const v = await requireViewer({ allowUnfinishedOnboarding: true })
  if (v.user.onboarding_done) redirect((await signedInHome()) ?? '/login')
  const n = Number((await params).step)
  if (!Number.isInteger(n) || n < 1 || n > 4) notFound()
  if (n > v.user.onboarding_step) redirect(`/onboarding/${v.user.onboarding_step}`)
  const u = v.user
  const p = userPrincipal(u, v.ws.id, v.ws.role)
  const portfolios = n >= 3 ? await listPortfolios(p) : []
  const items = n === 4 ? await checklist(u, v.ws.id) : []
  const today = new Date().toISOString().slice(0, 10)
  return (
    <div className="mx-auto min-h-dvh max-w-5xl px-5 py-8">
      <header className="mb-8 flex items-center justify-between">
        <span className="text-lg font-semibold tracking-tight">Sentinel</span>
        <form action={logoutAction}><button className="text-sm text-muted underline">Log out</button></form>
      </header>
      <nav aria-label="Setup steps" className="mb-8">
        <ol className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          {STEPS.map((s, i) => (
            <li key={s} aria-current={i + 1 === n ? 'step' : undefined} className={cn(i + 1 === n ? 'font-semibold text-ink' : i + 1 <= u.onboarding_step ? 'text-ink-2' : 'text-muted')}>
              {i + 1 <= u.onboarding_step && i + 1 !== n ? <Link href={`/onboarding/${i + 1}`} className="underline">{i + 1}. {s}</Link> : `${i + 1}. ${s}`}
            </li>
          ))}
        </ol>
      </nav>
      <main id="main">
        {n === 1 && (
          <section className="max-w-md">
            <h1 className="text-2xl font-semibold tracking-tight">Tell us who you are</h1>
            <p className="mt-1 text-sm text-muted">Helps tailor your workspace. Everything here is a simulation.</p>
            <ActionForm action={step1Action} submit="Continue" className="mt-6" keep>
              <Field label="Name" htmlFor="name"><Input id="name" name="name" defaultValue={u.name} required /></Field>
              <Field label="Organisation" htmlFor="org_name" hint="Optional."><Input id="org_name" name="org_name" defaultValue={u.org_name} /></Field>
              <Field label="Role" htmlFor="role_title">
                <Select id="role_title" name="role_title" defaultValue={u.role_title || 'analyst'}>
                  <option value="investor">Individual investor</option>
                  <option value="student">Student</option>
                  <option value="analyst">Analyst</option>
                  <option value="developer">Developer</option>
                  <option value="admin">Risk / workspace admin</option>
                  <option value="other">Other</option>
                </Select>
              </Field>
            </ActionForm>
          </section>
        )}
        {n === 2 && (
          <section className="max-w-md">
            <h1 className="text-2xl font-semibold tracking-tight">How will you use Sentinel?</h1>
            <ActionForm action={step2Action} submit="Continue" className="mt-6" keep>
              <Field label="User type" htmlFor="use_case">
                <Select id="use_case" name="use_case" defaultValue={u.use_case || 'investor'}>
                  <option value="investor">Investor (track exposure & drawdown)</option>
                  <option value="student">Student (learn risk formulas)</option>
                  <option value="developer">Developer (snapshots API & webhooks)</option>
                </Select>
              </Field>
              <Field label="Theme" htmlFor="theme">
                <Select id="theme" name="theme" defaultValue={u.theme}><option value="system">Match my system</option><option value="light">Light</option><option value="dark">Dark</option></Select>
              </Field>
              <fieldset className="space-y-2"><legend className="mb-1 text-sm font-medium">Email notifications</legend>
                <Check name="n_alerts" label="Limit breach alerts opened, escalated or resolved" defaultChecked={u.notif_prefs.breach !== false} />
                <Check name="n_data_quality" label="Stale prices or low coverage warnings" defaultChecked={u.notif_prefs.quality !== false} />
                <Check name="n_limits" label="Snapshot compute failures" defaultChecked={u.notif_prefs.snapshot !== false} />
                <Check name="n_invites" label="Workspace invitations" defaultChecked={u.notif_prefs.invites !== false} />
                <Check name="n_product" label="Product news" defaultChecked={!!u.notif_prefs.product} />
              </fieldset>
            </ActionForm>
          </section>
        )}
        {n === 3 && (
          <section className="max-w-xl">
            <h1 className="text-2xl font-semibold tracking-tight">Set up your first portfolio</h1>
            <p className="mt-2 text-sm text-ink-2">
              {portfolios.length
                ? <>Your portfolio <b>{portfolios[0]!.name}</b> ({portfolios[0]!.base_currency}) is ready. Continue to review the launch checklist or import another snapshot.</>
                : <>Name your portfolio, choose its reporting currency, import positions (CSV upload, paste, or load the sample book) and pick a default limits template.</>}
            </p>
            <ActionForm action={step3Action} submit="Continue" className="mt-6" keep>
              <div className="grid gap-4 sm:grid-cols-[1fr_140px]">
                <Field label="Portfolio name" htmlFor="portfolio"><Input id="portfolio" name="portfolio" defaultValue={portfolios[0]?.name ?? 'Core portfolio'} required maxLength={80} /></Field>
                <Field label="Currency" htmlFor="currency">
                  <Select id="currency" name="currency" defaultValue={portfolios[0]?.base_currency ?? 'USD'}>
                    <option value="USD">USD</option><option value="EUR">EUR</option><option value="GBP">GBP</option>
                  </Select>
                </Field>
              </div>
              <Field label="Default limits template" htmlFor="template">
                <Select id="template" name="template" defaultValue="balanced">
                  {(Object.entries(LIMIT_TEMPLATES) as Array<[string, { label: string }]>).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
                </Select>
              </Field>
              <Field label="Initial positions" htmlFor="source" hint="You can also upload or paste a CSV below to override the sample.">
                <Select id="source" name="source" defaultValue="sample">
                  <option value="sample">Load fictional sample book (ACME at 14% of NAV)</option>
                  <option value="skip">I will import positions later</option>
                </Select>
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Snapshot date" htmlFor="as_of"><Input id="as_of" name="as_of" type="date" defaultValue={today} /></Field>
                <Field label="CSV file (optional)" htmlFor="file"><Input id="file" name="file" type="file" accept=".csv,text/csv" className="pt-2" /></Field>
              </div>
              <Field label="Or paste CSV rows (optional)" htmlFor="paste" hint="symbol,quantity,price">
                <Textarea id="paste" name="paste" placeholder={'symbol,quantity,price\nACME,400,88.10\nNOVA,250,112.40'} />
              </Field>
            </ActionForm>
          </section>
        )}
        {n === 4 && (
          <section>
            <h1 className="text-2xl font-semibold tracking-tight">Your launch checklist</h1>
            <p className="mt-2 max-w-2xl text-sm text-ink-2">This is the whole tutorial: seven things, in order. Each link opens the right page in your workspace. You can finish now and keep the list on your dashboard.</p>
            <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
              <div className="rounded-lg border border-line bg-surface p-5"><Checklist items={items} /></div>
              <aside className="space-y-4">
                <p className="text-sm text-muted">Everything you will see is simulated: fictional instruments, virtual portfolios, and no real funds or broker connectivity. Not investment advice.</p>
                <form action={finishOnboardingAction}><Button type="submit" className="w-full">Finish onboarding</Button></form>
              </aside>
            </div>
          </section>
        )}
      </main>
    </div>
  )
}
