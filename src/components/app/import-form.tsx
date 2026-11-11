'use client'
import { startTransition, useActionState, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Field, Input, Textarea } from '@/components/ui/form'
import type { FormAction, FormState } from '@/components/ui/form'

export function ImportForm({ action, portfolioId, defaultDate, sampleCsv, sampleCsv2, sampleCash }: { action: FormAction; portfolioId: string; defaultDate: string; sampleCsv: string; sampleCsv2?: string; sampleCash: number }) {
  const [state, run, pending] = useActionState<FormState, FormData>(action, {})
  const [mode, setMode] = useState<'file' | 'paste' | 'manual'>('file')
  const [paste, setPaste] = useState('')
  const [cash, setCash] = useState('')
  const [rows, setRows] = useState([0, 1, 2, 3])
  useEffect(() => { if (state.redirect) window.location.assign(state.redirect) }, [state.redirect])
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const fd = new FormData(e.currentTarget)
        const who = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
        if (who?.name) fd.set(who.name, who.value)
        startTransition(() => run(fd))
      }}
      className="space-y-5"
    >
      <input type="hidden" name="portfolio" value={portfolioId} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Snapshot date" htmlFor="as_of" hint="End-of-day. Not in the future."><Input id="as_of" name="as_of" type="date" defaultValue={defaultDate} required /></Field>
        <Field label="Cash" htmlFor="cash" hint="In the portfolio currency."><Input id="cash" name="cash" inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} placeholder="0" /></Field>
        <Field label="Net flow of the day" htmlFor="net_flow" hint="Money added (+) or taken out (-). Keeps drawdown honest."><Input id="net_flow" name="net_flow" inputMode="decimal" defaultValue="0" /></Field>
      </div>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Positions</legend>
        <div role="tablist" aria-label="How to enter positions" className="mb-3 inline-flex rounded-md border border-line-strong bg-surface p-0.5 text-sm">
          {([['file', 'Upload a CSV'], ['paste', 'Paste CSV'], ['manual', 'Type them in']] as const).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => setMode(k)} className={`rounded px-3 py-1 ${mode === k ? 'bg-accent text-accent-ink' : 'text-ink-2 hover:bg-surface-2'}`}>{l}</button>
          ))}
        </div>
        <div hidden={mode !== 'file'}>
          <Field label="CSV file" htmlFor="file" hint="Header row with symbol and quantity; price, currency, asset_class, sector and region are optional. Up to 1 MB."><input id="file" name="file" type="file" accept=".csv,text/csv" className="block w-full text-sm" /></Field>
        </div>
        <div hidden={mode !== 'paste'}>
          <Field label="CSV text" htmlFor="paste"><Textarea id="paste" name="paste" value={paste} onChange={(e) => setPaste(e.target.value)} rows={8} className="num text-[13px]" placeholder={'symbol,quantity,price\nACME,1400,100'} /></Field>
        </div>
        <div hidden={mode !== 'manual'} className="space-y-2">
          {rows.map((r) => (
            <div key={r} className="grid grid-cols-[1fr_1fr_1fr] gap-2">
              <Input name="m_symbol" aria-label={`Symbol, row ${r + 1}`} placeholder="Symbol" autoCapitalize="characters" />
              <Input name="m_qty" aria-label={`Quantity, row ${r + 1}`} placeholder="Quantity" inputMode="decimal" />
              <Input name="m_price" aria-label={`Price, row ${r + 1}`} placeholder="Price (optional)" inputMode="decimal" />
            </div>
          ))}
          <Button type="button" variant="ghost" onClick={() => setRows((x) => [...x, x.length])}>Add a row</Button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2 text-sm">
          <Button type="button" variant="secondary" onClick={() => { setMode('paste'); setPaste(sampleCsv); setCash(String(sampleCash)) }}>Fill with the sample (ACME at 14%)</Button>
          {sampleCsv2 && <Button type="button" variant="secondary" onClick={() => { setMode('paste'); setPaste(sampleCsv2); setCash(String(sampleCash)) }}>Fill with the next-day sample (ACME at 19%)</Button>}
        </div>
      </fieldset>
      {state.error && <p role="alert" className="text-sm text-crit">{state.error}</p>}
      {state.ok && <p role="status" className="text-sm text-ok">{state.ok}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" name="intent" value="import" disabled={pending}>{pending ? 'Working' : 'Import and measure'}</Button>
        <Button type="submit" name="intent" value="check" variant="secondary" disabled={pending}>Check the file first</Button>
      </div>
    </form>
  )
}
