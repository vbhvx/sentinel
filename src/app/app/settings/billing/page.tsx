import { ActionForm, Field, Input } from '@/components/ui/form'
import { Button } from '@/components/ui/button'
import { Badge, Panel, Table, Td, Th, fmtDate } from '@/components/ui/bits'
import { getSubscription, listCards, listInvoices } from '@/server/billing'
import { requireViewer } from '@/server/session'
import { PLANS, PLAN_ORDER, money } from '@/lib/plans'
import { addCardAction, cancelPlanAction, changePlanAction, removeCardAction, resumePlanAction } from '../actions'

export const metadata = { title: 'Billing' }

export default async function Billing({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const v = await requireViewer()
  const sp = await searchParams
  const [sub, cards, invoices] = await Promise.all([getSubscription(v.ws.id), listCards(v.ws.id), listInvoices(v.ws.id)])
  const owner = v.ws.role === 'owner'
  const cur = PLANS[sub.plan]
  return (
    <div className="max-w-4xl space-y-6">
      <p className="rounded border border-line bg-surface-2 p-3 text-sm text-ink-2">Billing is a simulation. No money moves, no card number is stored (only the brand and last four digits), and invoices are records inside this app. Use the card 4242 4242 4242 4242.</p>
      {sp.ok && <p role="status" className="rounded border border-ok/40 bg-ok-soft p-3 text-sm">{sp.ok}</p>}
      {sp.error && <p role="alert" className="rounded border border-crit/40 bg-crit-soft p-3 text-sm text-crit">{sp.error}</p>}
      <Panel title="Current plan" action={<Badge tone="accent">{cur.name}</Badge>}>
        <p className="text-sm text-ink-2">
          {money(cur.priceCents)} a month. Period {fmtDate(sub.period_start, v.user.timezone)} to {fmtDate(sub.period_end, v.user.timezone)}.
          {sub.cancel_at_period_end && <> Ends at the period end, then moves to Free.</>}
          {sub.scheduled_plan && <> Moves to {PLANS[sub.scheduled_plan].name} at the period end.</>}
        </p>
        {owner && sub.plan !== 'free' && (
          <div className="mt-3">{sub.cancel_at_period_end || sub.scheduled_plan ? <form action={resumePlanAction}><Button variant="secondary">Keep {cur.name}</Button></form> : <form action={cancelPlanAction}><Button variant="secondary">Cancel at period end</Button></form>}</div>
        )}
      </Panel>
      <div className="grid gap-4 md:grid-cols-3">
        {PLAN_ORDER.map((id) => {
          const p = PLANS[id]
          const here = id === sub.plan
          const up = PLAN_ORDER.indexOf(id) > PLAN_ORDER.indexOf(sub.plan)
          return (
            <section key={id} className={`rounded-lg border p-4 ${here ? 'border-accent' : 'border-line'} bg-surface`} aria-label={`${p.name} plan`}>
              <h2 className="font-semibold">{p.name} <span className="num ml-1 text-sm font-normal text-muted">{money(p.priceCents)}/mo</span></h2>
              <ul className="mt-2 space-y-1 text-sm text-ink-2">{p.features.slice(0, 4).map((f) => <li key={f}>{f}</li>)}</ul>
              <div className="mt-4">
                {here ? <p className="text-sm text-muted">Your plan</p> : owner ? (
                  <form action={changePlanAction}><input type="hidden" name="plan" value={id} /><Button variant={up ? 'primary' : 'secondary'} className="w-full">{up ? `Upgrade to ${p.name}` : `Switch to ${p.name} at period end`}</Button></form>
                ) : <p className="text-sm text-muted">Only the owner changes plans.</p>}
              </div>
            </section>
          )
        })}
      </div>
      <Panel title="Payment cards">
        {cards.length === 0 ? <p className="mb-4 text-sm text-muted">No card on file. A paid plan needs one.</p> : (
          <ul className="mb-4 divide-y divide-line text-sm">
            {cards.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span>{c.brand} ending <span className="num">{c.last4}</span>, expires <span className="num">{String(c.exp_month).padStart(2, '0')}/{c.exp_year}</span> {c.is_default && <Badge>default</Badge>}</span>
                {owner && (
                  <details><summary className="cursor-pointer text-crit">Remove</summary>
                    <div className="mt-2 w-64"><ActionForm action={removeCardAction} submit="Remove card" variant="danger" keep><input type="hidden" name="id" value={c.id} /><Field label="Password" htmlFor={`rc-${c.id}`}><Input id={`rc-${c.id}`} name="password" type="password" autoComplete="current-password" required /></Field></ActionForm></div>
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
        {owner && (
          <ActionForm action={addCardAction} submit="Add card" keep className="grid gap-4 sm:grid-cols-3 [&_p]:sm:col-span-3 [&>button]:sm:w-fit">
            <Field label="Card number" htmlFor="cn"><Input id="cn" name="number" inputMode="numeric" autoComplete="off" placeholder="4242 4242 4242 4242" required /></Field>
            <Field label="Expiry (MM/YY)" htmlFor="ce"><Input id="ce" name="exp" autoComplete="off" placeholder="12/30" required /></Field>
            <Field label="Name on card" htmlFor="ch"><Input id="ch" name="holder" autoComplete="off" required /></Field>
          </ActionForm>
        )}
      </Panel>
      <Panel title="Invoices" className="[&>div]:p-0">
        {invoices.length === 0 ? <p className="p-4 text-sm text-muted">No invoices yet.</p> : (
          <Table caption="Invoices">
            <thead><tr><Th>Number</Th><Th>Date</Th><Th>Description</Th><Th>Card</Th><Th right>Amount</Th><Th>Status</Th></tr></thead>
            <tbody>{invoices.map((i) => <tr key={i.id}><Td mono>{i.number}</Td><Td className="text-muted">{fmtDate(i.created_at, v.user.timezone)}</Td><Td>{i.description}</Td><Td mono>{i.card_last4 ?? '-'}</Td><Td right mono>{money(i.amount_cents)}</Td><Td><Badge tone="ok">{i.status} (simulated)</Badge></Td></tr>)}</tbody>
          </Table>
        )}
      </Panel>
    </div>
  )
}
