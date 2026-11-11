'use client'
import { startTransition, useActionState } from 'react'
import { Button } from '@/components/ui/button'
import { Field, Input, Select } from '@/components/ui/form'
import { Table, Td, Th } from '@/components/ui/bits'
import { whatIfAction } from '@/app/app/portfolios/[id]/concentration/actions'
import type { WhatIfState } from '@/app/app/portfolios/[id]/concentration/actions'

const LABELS: Record<string, [string, (x: number) => string]> = {
  maxPositionWeight: ['Largest position (of NAV)', (x) => `${(x * 100).toFixed(1)}%`],
  top5: ['Top 5 weight', (x) => `${(x * 100).toFixed(1)}%`],
  hhi: ['HHI', (x) => x.toFixed(3)],
  effectiveN: ['Effective N', (x) => x.toFixed(2)],
  sectorHhi: ['Sector HHI', (x) => x.toFixed(3)],
  leverage: ['Leverage', (x) => `${x.toFixed(2)}x`],
}

export function WhatIf({ portfolioId, symbols }: { portfolioId: string; symbols: string[] }) {
  const [state, run, pending] = useActionState<WhatIfState, FormData>(whatIfAction, {})
  const r = state.result
  return (
    <div>
      <form onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); startTransition(() => run(fd)) }} className="grid gap-3 sm:grid-cols-[9rem_1fr_7rem_7rem_auto] sm:items-end">
        <input type="hidden" name="portfolio" value={portfolioId} />
        <Field label="Trade" htmlFor="wi-kind"><Select id="wi-kind" name="kind" defaultValue="sell_pct"><option value="sell_pct">Sell percent</option><option value="sell">Sell quantity</option><option value="buy">Buy quantity</option></Select></Field>
        <Field label="Symbol" htmlFor="wi-sym"><Input id="wi-sym" name="symbol" list="wi-symbols" defaultValue={symbols[0] ?? ''} required /></Field>
        <Field label="Amount" htmlFor="wi-amt"><Input id="wi-amt" name="amount" inputMode="decimal" defaultValue="20" required /></Field>
        <Field label="Price" htmlFor="wi-px" hint="Buys only."><Input id="wi-px" name="price" inputMode="decimal" /></Field>
        <Button type="submit" disabled={pending}>{pending ? 'Running' : 'Run what-if'}</Button>
        <datalist id="wi-symbols">{symbols.map((s) => <option key={s} value={s} />)}</datalist>
      </form>
      <div aria-live="polite" className="mt-4">
        {state.error && <p role="alert" className="text-sm text-crit">{state.error}</p>}
        {r && (
          <div className="space-y-4">
            <div className="overflow-hidden rounded-md border border-line">
              <Table caption="What-if: before and after">
                <thead><tr><Th>Measure</Th><Th right>Before</Th><Th right>After</Th></tr></thead>
                <tbody>{Object.entries(LABELS).map(([k, [l, f]]) => <tr key={k}><Td>{l}</Td><Td right mono>{f((r.before as Record<string, number>)[k]!)}</Td><Td right mono>{f((r.after as Record<string, number>)[k]!)}</Td></tr>)}</tbody>
              </Table>
            </div>
            <div>
              <p className="mb-1 text-sm font-medium">Limits</p>
              {r.limits.length === 0 ? <p className="text-sm text-muted">No enabled limits to check.</p> : (
                <ul className="space-y-1 text-sm">
                  {r.limits.map((l) => <li key={l.limit_id}>{l.name}: {l.newly_breached ? <span className="font-medium text-crit">would breach</span> : l.would_breach ? <span className="font-medium text-warn">still breaching</span> : l.breaches_before ? <span className="font-medium text-ok">would clear the breach</span> : <span className="text-ok">stays within the limit</span>}</li>)}
                </ul>
              )}
            </div>
            <p className="text-xs text-muted">Nothing was saved. Metrics as of {r.as_of}. Simulation; not advice.</p>
          </div>
        )}
      </div>
    </div>
  )
}
