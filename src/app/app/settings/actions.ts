'use server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { asViewer, str } from '@/app/_lib'
import { clearSessionCookie, setWorkspaceCookie } from '@/server/session'
import { deactivateAccount, deleteAccount, updateProfile } from '@/server/identity'
import { addCard, cancelAtPeriodEnd, changePlan, removeCard, resumeSubscription } from '@/server/billing'
import { changeMemberRole, configureWorkspace, createWorkspace, deleteWorkspace, inviteMember, listWorkspaces, removeMember, revokeInvitation } from '@/server/workspaces'
import { PLANS } from '@/lib/plans'
import type { FormState } from '@/components/ui/form'

export async function saveAccountAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v) => {
    await updateProfile(v.user.id, {
      name: str(fd, 'name'),
      locale: str(fd, 'locale'),
      timezone: str(fd, 'timezone'),
      theme: str(fd, 'theme') as 'system' | 'light' | 'dark',
      notif_prefs: {
        breach: fd.get('n_alerts') === 'on',
        quality: fd.get('n_data_quality') === 'on',
        snapshot: fd.get('n_limits') === 'on',
        invites: fd.get('n_invites') === 'on',
        product: fd.get('n_product') === 'on',
      },
    })
    revalidatePath('/', 'layout')
    return { ok: 'Saved.' }
  })
}

export async function deactivateAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v, _p2, ctx) => {
    await deactivateAccount(v.user, str(fd, 'password'), ctx)
    await clearSessionCookie()
    return { redirect: '/login' }
  })
}

export async function deleteAccountAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v, _p2, ctx) => {
    if (str(fd, 'confirm') !== 'delete') return { error: 'Type "delete" to confirm.' }
    await deleteAccount(v.user, str(fd, 'password'), ctx)
    await clearSessionCookie()
    return { redirect: '/login' }
  })
}

export async function inviteAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v) => {
    await inviteMember(v.user, v.ws.id, str(fd, 'email'), str(fd, 'role'))
    revalidatePath('/app/settings/members')
    return { ok: 'Invitation sent. It lands in the dev mailbox.' }
  })
}
export async function revokeInviteAction(fd: FormData): Promise<void> {
  await asViewer(async (v) => { await revokeInvitation(v.user, v.ws.id, str(fd, 'id')); revalidatePath('/app/settings/members') })
}
export async function roleAction(fd: FormData): Promise<void> {
  await asViewer(async (v) => { await changeMemberRole(v.user, v.ws.id, str(fd, 'user'), str(fd, 'role')); revalidatePath('/app/settings/members') })
}
export async function removeMemberAction(fd: FormData): Promise<void> {
  await asViewer(async (v) => {
    await removeMember(v.user, v.ws.id, str(fd, 'user'))
    revalidatePath('/app/settings/members')
  })
}

export async function changePlanAction(fd: FormData): Promise<void> {
  const r = await asViewer(async (v) => {
    const out = await changePlan(v.user, v.ws.id, str(fd, 'plan'))
    revalidatePath('/', 'layout')
    return { ok: out.effective === 'now' ? `Now on ${PLANS[out.plan].name}.` : `${PLANS[out.plan].name} starts at the end of this period.` }
  })
  redirect(`/app/settings/billing?${r.error ? `error=${encodeURIComponent(r.error)}` : `ok=${encodeURIComponent(r.ok ?? '')}`}`)
}
export async function cancelPlanAction(): Promise<void> {
  await asViewer(async (v) => { await cancelAtPeriodEnd(v.user, v.ws.id); revalidatePath('/app/settings/billing') })
}
export async function resumePlanAction(): Promise<void> {
  await asViewer(async (v) => { await resumeSubscription(v.user, v.ws.id); revalidatePath('/app/settings/billing') })
}
export async function addCardAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v) => {
    await addCard(v.user, v.ws.id, { number: str(fd, 'number'), exp: str(fd, 'exp'), holder: str(fd, 'holder') })
    revalidatePath('/app/settings/billing')
    return { ok: 'Card saved (simulated: only the brand and last four digits are kept).' }
  })
}
export async function removeCardAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v) => {
    await removeCard(v.user, v.ws.id, str(fd, 'id'), str(fd, 'password'))
    revalidatePath('/app/settings/billing')
    return { ok: 'Card removed.' }
  })
}

export async function createWorkspaceAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v) => {
    const ws = await createWorkspace(v.user, str(fd, 'name'))
    await setWorkspaceCookie(ws.id)
    revalidatePath('/', 'layout')
    return { redirect: '/app' }
  })
}
export async function configureWorkspaceAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v) => {
    const ws = await configureWorkspace(v.user, str(fd, 'id'), { name: str(fd, 'name'), slug: str(fd, 'slug') })
    revalidatePath('/', 'layout')
    return { ok: `Saved (${ws.slug}).` }
  })
}
export async function deleteWorkspaceAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v) => {
    await deleteWorkspace(v.user, str(fd, 'id'), str(fd, 'password'))
    const rest = (await listWorkspaces(v.user.id))[0]
    if (rest) await setWorkspaceCookie(rest.id)
    revalidatePath('/', 'layout')
    return { redirect: rest ? '/app' : '/' }
  })
}
