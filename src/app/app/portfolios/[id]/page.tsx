import { RiskDashboard } from '@/components/risk/dashboard'
import { LinkButton } from '@/components/ui/button'
import { ActionForm } from '@/components/ui/form'
import { Empty } from '@/components/ui/bits'
import { dashboardModel, portfolioCtx } from '../_data'
import { sampleAction } from '../actions'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Risk dashboard' }

export default async function PortfolioRisk({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const c = await portfolioCtx(id)
  const model = await dashboardModel(c)
  if (!model) {
    return (
      <Empty title={c.newest ? `The ${c.newest.as_of} snapshot is ${c.newest.status}` : 'No positions yet'}>
        {c.newest?.error ? <p className="mb-3">{c.newest.error}</p> : <p className="mb-3">Import a CSV, type positions in, or load the sample portfolio to see exposure, concentration and drawdown.</p>}
        {c.canEdit && (
          <div className="mt-3 flex flex-wrap items-center justify-center gap-3">
            <LinkButton href={`/app/portfolios/${id}/import`}>Import positions</LinkButton>
            <ActionForm action={sampleAction} submit="Load the sample portfolio" variant="secondary" className="space-y-0" keep>
              <input type="hidden" name="portfolio" value={id} /><input type="hidden" name="kind" value="day1" />
            </ActionForm>
          </div>
        )}
      </Empty>
    )
  }
  return <RiskDashboard m={model} />
}
