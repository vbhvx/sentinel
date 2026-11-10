'use server'
import { revalidatePath } from 'next/cache'
import { asViewer, str } from '@/app/_lib'
import { AppError } from '@/server/errors'
import { applyTemplate, createLimit, deleteLimit, updateLimit } from '@/server/limits'
import { createPortfolio, deletePortfolio, setAccess, setArchived, updatePortfolio } from '@/server/portfolios'
import { loadSample } from '@/server/samples'
import type { SampleKind } from '@/server/samples'
import { importCsv, previewCsv, putSnapshot } from '@/server/snapshots'
import { METRICS, SCOPE_DIMS, isMetric, toStored } from '@/risk/limits'
import type { LimitSpec } from '@/risk/limits'
import type { FormState } from '@/components/ui/form'
import { parsePositionsCsv } from '@/risk/csv'

const num = (fd: FormData, k: string, dflt = 0): number => {
  const raw = str(fd, k).trim().replace(/,/g, '')
  if (raw === '') return dflt
  const n = Number(raw)
  if (!Number.isFinite(n)) throw new AppError('BAD_REQUEST', `${k.replace('_', ' ')} must be a number.`)
  return n
}

export async function createPortfolioAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (_v, p) => {
    const pf = await createPortfolio(p, { name: str(fd, 'name'), base_currency: (str(fd, 'currency') || 'USD') as never, allow_short: fd.get('allow_short') === 'on' })
    revalidatePath('/app', 'layout')
    return { redirect: `/app/portfolios/${pf.id}/import` }
  })
}

/** CSV by upload or paste, or manual rows. All rows or none. `intent=check` only validates and previews. */
export async function importAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v, p) => {
    const id = str(fd, 'portfolio')
    const asOf = str(fd, 'as_of')
    const extra = { cash: num(fd, 'cash'), net_flow: num(fd, 'net_flow') }
    let text: string
    const file = fd.get('file')
    if (file instanceof File && file.size > 0) {
      if (file.size > 1_000_000) throw new AppError('PAYLOAD_TOO_LARGE', 'The file is larger than 1 MB.')
      text = await file.text()
    } else if (str(fd, 'paste').trim()) text = str(fd, 'paste')
    else {
      const sym = fd.getAll('m_symbol').map(String), qty = fd.getAll('m_qty').map(String), px = fd.getAll('m_price').map(String)
      const rows = sym.map((s, i) => ({ s: s.trim(), q: (qty[i] ?? '').trim(), p: (px[i] ?? '').trim() })).filter((r) => r.s || r.q)
      if (!rows.length) return { error: 'Choose a file, paste a CSV, or type at least one position.' }
      text = ['symbol,quantity,price', ...rows.map((r) => `${r.s},${r.q},${r.p}`)].join('\n')
    }
    if (str(fd, 'intent') === 'check') {
      const pv = previewCsv(text)
      if (pv.errors.length) return { error: `${pv.errors.length} problem${pv.errors.length > 1 ? 's' : ''}. ${pv.errors.slice(0, 4).map((e) => `Line ${e.line}: ${e.message}`).join(' ')}` }
      return { ok: `${pv.rows} positions read. Columns: ${Object.values(pv.columns).join(', ')}. First rows: ${pv.sample.slice(0, 4).map((s) => `${s.symbol} x ${s.quantity}`).join(', ')}.` }
    }
    const r = await importCsv(p, id, asOf, text, extra)
    revalidatePath('/app', 'layout')
    if (r.status === 'failed') return { error: `The snapshot was stored but could not be measured: ${r.error}` }
    const note = r.warnings.excluded.length ? ` Left out for lack of a price: ${r.warnings.excluded.join(', ')}.` : ''
    void v
    return { ok: `Imported and measured.${note}`, redirect: `/app/portfolios/${id}` }
  })
}

export async function sampleAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (_v, p) => {
    const id = str(fd, 'portfolio')
    const kind = str(fd, 'kind') as SampleKind
    const r = await loadSample(p, id, kind)
    revalidatePath('/app', 'layout')
    return { ok: kind === 'history' ? 'Loaded 150 business days. Open Drawdown and History.' : `Loaded. Status: ${r.status}.`, redirect: kind === 'day2' ? `/app/portfolios/${id}/limits` : `/app/portfolios/${id}` }
  })
}

export async function templateAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (_v, p) => {
    const n = await applyTemplate(p, str(fd, 'portfolio'), str(fd, 'template'))
    revalidatePath('/app', 'layout')
    return { ok: n ? `Added ${n} limits.` : 'No limits added.' }
  })
}

export async function addSnapshotAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (_v, p) => {
    const id = str(fd, 'portfolio')
    const parsed = parsePositionsCsv(str(fd, 'csv'))
    if (parsed.errors.length) return { error: `Line ${parsed.errors[0]!.line}: ${parsed.errors[0]!.message}` }
    const r = await putSnapshot(p, id, str(fd, 'as_of'), { cash: num(fd, 'cash'), net_flow: num(fd, 'net_flow'), positions: parsed.rows.map((x) => ({ ...x, price: x.price ?? undefined })) }, 'ui')
    revalidatePath('/app', 'layout')
    if (r.status === 'failed') return { error: `Stored but not measured: ${r.error}` }
    return { ok: `${r.created ? 'Added' : 'Replaced'} the snapshot for ${str(fd, 'as_of')}. Status: ${r.status}.`, redirect: `/app/portfolios/${id}` }
  })
}

function limitFields(fd: FormData) {
  const metric = str(fd, 'metric')
  if (!isMetric(metric)) throw new AppError('UNKNOWN_METRIC', `Choose one of: ${METRICS.join(', ')}.`)
  const dim = str(fd, 'dim')
  const scopeDim = SCOPE_DIMS.find((d) => d === dim) ?? 'sector'
  const scope: LimitSpec['scope'] = metric === 'bucket_weight' ? { dim: scopeDim, bucket: str(fd, 'bucket').trim() || '*' } : { dim: 'portfolio' }
  return { metric, scope, operator: str(fd, 'operator') as never, threshold: toStored(metric, num(fd, 'threshold', Number.NaN)), severity: (str(fd, 'severity') || 'WARN') as never, cooldown_minutes: num(fd, 'cooldown', 60), name: str(fd, 'name').trim() || undefined }
}

export async function createLimitAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (_v, p) => {
    const f = limitFields(fd)
    if (!Number.isFinite(f.threshold)) return { error: 'Enter a threshold.' }
    await createLimit(p, str(fd, 'portfolio'), { ...f, locked: fd.get('locked') === 'on' })
    revalidatePath('/app', 'layout')
    return { ok: 'Limit saved and checked against the latest snapshot.' }
  })
}

export async function updateLimitAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (_v, p) => {
    const f = limitFields(fd)
    if (!Number.isFinite(f.threshold)) return { error: 'Enter a threshold.' }
    await updateLimit(p, str(fd, 'id'), { ...f, enabled: fd.get('enabled') === 'on', locked: fd.get('locked') === 'on' }, Number(str(fd, 'version')) || undefined)
    revalidatePath('/app', 'layout')
    return { ok: 'Limit updated.' }
  })
}

export async function deleteLimitAction(fd: FormData): Promise<void> {
  await asViewer(async (_v, p) => { await deleteLimit(p, str(fd, 'id')); revalidatePath('/app', 'layout') })
}

export async function portfolioSettingsAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (_v, p) => {
    await updatePortfolio(p, str(fd, 'portfolio'), {
      name: str(fd, 'name'), allow_short: fd.get('allow_short') === 'on', cash_policy: fd.get('allow_negative') === 'on' ? 'allow_negative' : 'no_margin',
      stale_limit_days: num(fd, 'stale_days', 3), restricted: fd.get('restricted') === 'on',
    })
    revalidatePath('/app', 'layout')
    return { ok: 'Saved.' }
  })
}

export async function archiveAction(fd: FormData): Promise<void> {
  await asViewer(async (_v, p) => { await setArchived(p, str(fd, 'portfolio'), fd.get('archive') === '1'); revalidatePath('/app', 'layout') })
}

export async function deletePortfolioAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (_v, p) => {
    await deletePortfolio(p, str(fd, 'portfolio'), str(fd, 'password'))
    revalidatePath('/app', 'layout')
    return { redirect: '/app/portfolios' }
  })
}

export async function accessAction(fd: FormData): Promise<void> {
  await asViewer(async (_v, p) => { await setAccess(p, str(fd, 'portfolio'), str(fd, 'user'), str(fd, 'level') as never); revalidatePath('/app', 'layout') })
}
