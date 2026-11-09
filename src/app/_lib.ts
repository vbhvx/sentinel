import 'server-only'
import { redirect } from 'next/navigation'
import { AppError } from '@/server/errors'
import { requireViewer, requestContext } from '@/server/session'
import type { Viewer } from '@/server/session'
import { userPrincipal } from '@/server/principal'
import type { Principal } from '@/server/principal'
import type { FormState } from '@/components/ui/form'

export const str = (fd: FormData, k: string): string => String(fd.get(k) ?? '')

function toState(e: unknown): FormState {
  if (e instanceof AppError) return { error: e.message }
  console.error(JSON.stringify({ level: 'error', msg: (e as Error)?.message }))
  return { error: 'Something went wrong on our side. Try again.' }
}

/** Run a server action as the signed-in user. AppErrors become form messages; `redirect` is honoured outside the try block. */
export async function asViewer(fn: (v: Viewer, p: Principal, ctx: { ip: string; ua: string }) => Promise<FormState | void>, opts: { allowUnfinishedOnboarding?: boolean } = {}): Promise<FormState> {
  let out: FormState | void
  try {
    const v = await requireViewer(opts)
    out = await fn(v, userPrincipal(v.user, v.ws.id, v.ws.role), await requestContext())
  } catch (e) {
    if (isRedirect(e)) throw e
    return toState(e)
  }
  if (out && out.redirect && !out.error) redirect(out.redirect)
  return out ?? { ok: 'Saved.' }
}

export async function asGuest(fn: (ctx: { ip: string; ua: string }) => Promise<FormState | void>): Promise<FormState> {
  let out: FormState | void
  try {
    out = await fn(await requestContext())
  } catch (e) {
    if (isRedirect(e)) throw e
    return toState(e)
  }
  if (out && out.redirect && !out.error) redirect(out.redirect)
  return out ?? { ok: 'Done.' }
}

export function isRedirect(e: unknown): boolean {
  return typeof e === 'object' && e !== null && 'digest' in e && String((e as { digest: unknown }).digest).startsWith('NEXT_REDIRECT')
}
