import { ImportForm } from '@/components/app/import-form'
import { ActionForm } from '@/components/ui/form'
import { Panel } from '@/components/ui/bits'
import { addDays, sampleDay1, sampleDay2, snapshotCsv, todayDate } from '@/risk/sample'
import { portfolioCtx } from '../../_data'
import { importAction, sampleAction } from '../../actions'

export const metadata = { title: 'Import positions' }

export default async function ImportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const c = await portfolioCtx(id)
  if (!c.canEdit) return <p className="text-sm text-muted">Your role ({c.v.ws.role}) or this portfolio&apos;s access does not allow editing.</p>
  const d1 = sampleDay1()
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <Panel title="Import positions">
        <p className="mb-4 text-sm text-ink-2">One snapshot is one end-of-day date. Importing a date that already exists replaces it. {c.pf.allow_short ? 'Negative quantities are short positions.' : 'This portfolio is long only: negative quantities are refused.'}</p>
        <ImportForm action={importAction} portfolioId={id} defaultDate={addDays(todayDate(), -1)} sampleCsv={snapshotCsv(d1)} sampleCsv2={snapshotCsv(sampleDay2())} sampleCash={d1.cash} />
      </Panel>
      <div className="space-y-6">
        <Panel title="Or load a sample">
          <p className="mb-4 text-sm text-ink-2">Twelve fictional positions with generated prices, loaded through the same import path. Virtual funds only.</p>
          <div className="space-y-3">
            {[['day1', 'Sample positions', `Dated ${addDays(todayDate(), -1)}. ACME is 14% of NAV.`], ['day2', 'The next day', `Dated ${todayDate()}. ACME has run to 19% of NAV: the breach in the quick start.`], ['history', '150 days of history', 'Business days up to yesterday, with a deposit and a market dip, so Drawdown and History have something to show.']].map(([kind, label, note]) => (
              <ActionForm key={kind} action={sampleAction} submit={label!} variant="secondary" className="space-y-1" keep>
                <input type="hidden" name="portfolio" value={id} /><input type="hidden" name="kind" value={kind} />
                <p className="text-xs text-muted">{note}</p>
              </ActionForm>
            ))}
          </div>
        </Panel>
        <Panel title="CSV format">
          <pre tabIndex={0} className="num overflow-x-auto text-xs leading-6 text-ink-2">{`symbol,quantity,price,currency
ACME,1400,100.00,USD
NIMBUS,1558,64.20,USD`}</pre>
          <p className="mt-2 text-xs text-muted">Only symbol and quantity are required. A missing price uses the last known one for up to {c.pf.stale_limit_days} days (flagged stale) and is then left out.</p>
        </Panel>
      </div>
    </div>
  )
}
