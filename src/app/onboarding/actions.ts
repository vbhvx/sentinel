'use server'
import { revalidatePath } from 'next/cache'
import { asViewer, str } from '@/app/_lib'
import { query } from '@/server/db'
import { updateProfile } from '@/server/identity'
import { applyTemplate } from '@/server/limits'
import { createPortfolio, listPortfolios } from '@/server/portfolios'
import { loadSample } from '@/server/samples'
import { importCsv } from '@/server/snapshots'
import { AppError } from '@/server/errors'
import type { FormState } from '@/components/ui/form'

const advance = (userId: string, to: number) => query('UPDATE users SET onboarding_step = GREATEST(onboarding_step, $2) WHERE id = $1', [userId, to])
const opt = { allowUnfinishedOnboarding: true }
const prefs = (fd: FormData) => ({
  breach: fd.get('n_alerts') === 'on',
  quality: fd.get('n_data_quality') === 'on',
  snapshot: fd.get('n_limits') === 'on',
  invites: fd.get('n_invites') === 'on',
  product: fd.get('n_product') === 'on',
})

export async function step1Action(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v) => {
    await updateProfile(v.user.id, { name: str(fd, 'name'), org_name: str(fd, 'org_name'), role_title: str(fd, 'role_title') })
    await advance(v.user.id, 2)
    return { redirect: '/onboarding/2' }
  }, opt)
}

export async function step2Action(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v) => {
    await updateProfile(v.user.id, { use_case: str(fd, 'use_case'), theme: (str(fd, 'theme') || 'system') as 'system' | 'light' | 'dark', notif_prefs: prefs(fd) })
    await advance(v.user.id, 3)
    return { redirect: '/onboarding/3' }
  }, opt)
}

/** Creates the first portfolio (if none exists yet), optionally imports positions or loads the day-1 sample, and applies a default limits template. */
export async function step3Action(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (_v, p) => {
    const existing = await listPortfolios(p)
    const pf = existing[0] ?? await createPortfolio(p, {
      name: str(fd, 'portfolio') || 'Core portfolio',
      base_currency: ((str(fd, 'currency') || 'USD') as 'USD' | 'EUR' | 'GBP'),
    })
    const file = fd.get('file')
    const paste = str(fd, 'paste').trim()
    const asOf = str(fd, 'as_of') || new Date().toISOString().slice(0, 10)
    const load = str(fd, 'source')
    if (file instanceof File && file.size > 0) {
      if (file.size > 1_000_000) throw new AppError('PAYLOAD_TOO_LARGE', 'The file is larger than 1 MB.')
      await importCsv(p, pf.id, asOf, await file.text(), { cash: 0, net_flow: 0 })
    } else if (paste) {
      await importCsv(p, pf.id, asOf, paste, { cash: 0, net_flow: 0 })
    } else if (load === 'sample') {
      await loadSample(p, pf.id, 'day1')
    }
    const template = str(fd, 'template')
    if (template && template !== 'none' && !existing.length) {
      await applyTemplate(p, pf.id, template)
    }
    await advance(p.id, 4)
    revalidatePath('/', 'layout')
    return { redirect: '/onboarding/4' }
  }, opt)
}

export async function finishOnboardingAction(): Promise<void> {
  await asViewer(async (v) => {
    await query('UPDATE users SET onboarding_done = true, onboarding_step = 4 WHERE id = $1', [v.user.id])
    revalidatePath('/', 'layout')
    return { redirect: '/app' }
  }, opt)
}
