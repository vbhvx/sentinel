import { ActionForm, Field, Input, Select } from '@/components/ui/form'
import { Badge, Empty, PageHead, Panel, Table, Td, Th } from '@/components/ui/bits'
import { ASSET_CLASSES, classificationOverview, listClassifications } from '@/server/classifications'
import { can, userPrincipal } from '@/server/principal'
import { requireViewer } from '@/server/session'
import { deleteClassificationAction, saveClassificationAction } from './actions'

export const metadata = { title: 'Classifications' }
export const dynamic = 'force-dynamic'

export default async function ClassificationsPage() {
  const v = await requireViewer()
  const p = userPrincipal(v.user, v.ws.id, v.ws.role)
  const [overrides, overview] = await Promise.all([listClassifications(p), classificationOverview(p)])
  const bySymbol = new Map(overrides.map((o) => [o.symbol, o]))
  const edit = can(p, 'edit')

  return (
    <>
      <PageHead
        title="Classifications"
        sub="Workspace overrides replace the reference asset class, sector and region for a symbol. Saving an override recomputes every affected snapshot."
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Panel title="Symbols in this workspace" className="[&>div]:p-0">
          {overview.length === 0 ? (
            <div className="p-4"><Empty title="No symbols yet">Import positions or add an override on the right.</Empty></div>
          ) : (
            <Table caption="Instrument classifications and workspace overrides">
              <thead>
                <tr>
                  <Th>Symbol</Th>
                  <Th>Asset class</Th>
                  <Th>Sector</Th>
                  <Th>Region</Th>
                  <Th>Source</Th>
                  <Th><span className="sr-only">Actions</span></Th>
                </tr>
              </thead>
              <tbody>
                {overview.map((row) => {
                  const ov = bySymbol.get(row.symbol)
                  return (
                    <tr key={row.symbol}>
                      <Td mono className="font-medium">{row.symbol}</Td>
                      <Td>{ov?.asset_class ?? row.ref_asset_class ?? 'Unclassified'}</Td>
                      <Td>{ov?.sector ?? row.ref_sector ?? 'Unclassified'}</Td>
                      <Td>{ov?.region ?? row.ref_region ?? 'Unclassified'}</Td>
                      <Td>
                        {ov ? (
                          <Badge tone="accent">override v{ov.version}</Badge>
                        ) : row.ref_asset_class ? (
                          <Badge>reference</Badge>
                        ) : (
                          <Badge tone="warn">unclassified</Badge>
                        )}
                      </Td>
                      <Td right>
                        {edit && ov && (
                          <form action={deleteClassificationAction}>
                            <input type="hidden" name="id" value={ov.id} />
                            <button className="text-xs text-crit hover:underline">Reset</button>
                          </form>
                        )}
                      </Td>
                    </tr>
                  )
                })}
              </tbody>
            </Table>
          )}
        </Panel>
        <Panel title="Add or update override">
          {edit ? (
            <ActionForm action={saveClassificationAction} submit="Save override" keep>
              <Field label="Symbol" htmlFor="cls-sym" hint="Upper-case ticker, e.g. ACME.">
                <Input id="cls-sym" name="symbol" required maxLength={16} placeholder="ACME" className="num uppercase" />
              </Field>
              <Field label="Asset class" htmlFor="cls-ac">
                <Select id="cls-ac" name="asset_class" defaultValue="Equity">
                  {ASSET_CLASSES.map((ac) => <option key={ac} value={ac}>{ac}</option>)}
                </Select>
              </Field>
              <Field label="Sector" htmlFor="cls-sec">
                <Input id="cls-sec" name="sector" required maxLength={40} placeholder="Technology" />
              </Field>
              <Field label="Region" htmlFor="cls-reg">
                <Input id="cls-reg" name="region" required maxLength={40} placeholder="North America" />
              </Field>
            </ActionForm>
          ) : (
            <p className="text-sm text-muted">Your role ({v.ws.role}) can view classifications but cannot edit overrides.</p>
          )}
        </Panel>
      </div>
    </>
  )
}
