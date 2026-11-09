'use server'
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { cookies } from 'next/headers'
import { clearSessionCookie, getSession, setWorkspaceCookie, SESSION_COOKIE } from '@/server/session'
import { revokeByToken, sendVerification } from '@/server/identity'
import { membership } from '@/server/workspaces'
import { markAllRead, markRead } from '@/server/notifications'
import { asViewer, str } from '@/app/_lib'
import type { FormState } from '@/components/ui/form'

export async function switchWorkspaceAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v) => {
    const id = str(fd, 'workspace')
    if (!(await membership(v.user.id, id))) return { error: 'You are not a member of that workspace.' }
    await setWorkspaceCookie(id)
    return { ok: 'Switched.', redirect: '/app' }
  })
}

export async function logoutAction(): Promise<void> {
  const t = (await cookies()).get(SESSION_COOKIE)?.value
  if (t) await revokeByToken(t)
  await clearSessionCookie()
  redirect('/login')
}

export async function resendVerificationAction(_p: FormState, _fd: FormData): Promise<FormState> {
  return asViewer(async (v) => {
    if (v.user.email_verified_at) return { ok: 'Your email is already verified.' }
    await sendVerification(v.user)
    return { ok: 'Sent. Open the dev mailbox to follow the link.' }
  }, { allowUnfinishedOnboarding: true })
}

export async function markAllReadAction(): Promise<void> {
  const s = await getSession()
  if (!s) return
  await markAllRead(s.user.id)
  revalidatePath('/', 'layout')
}

export async function markReadAction(fd: FormData): Promise<void> {
  const s = await getSession()
  if (!s) return
  await markRead(s.user.id, String(fd.get('id') ?? ''))
  revalidatePath('/', 'layout')
}
