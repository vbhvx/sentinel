'use server'
import { asViewer, str } from '@/app/_lib'
import { setWorkspaceCookie } from '@/server/session'
import { acceptInvite } from '@/server/workspaces'
import type { FormState } from '@/components/ui/form'

export async function acceptInviteAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v) => {
    const ws = await acceptInvite(v.user, str(fd, 'token'))
    await setWorkspaceCookie(ws)
    return { redirect: '/app' }
  }, { allowUnfinishedOnboarding: true })
}
