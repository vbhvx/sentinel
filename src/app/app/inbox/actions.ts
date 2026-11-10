'use server'
import { revalidatePath } from 'next/cache'
import { asViewer, str } from '@/app/_lib'
import { createThread, reply, setStatus } from '@/server/inbox'
import type { FormState } from '@/components/ui/form'

export async function newThreadAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v) => {
    const id = await createThread(v.user.id, v.ws.id, str(fd, 'subject'), str(fd, 'body'))
    revalidatePath('/app/inbox')
    return { redirect: `/app/inbox?t=${id}` }
  })
}
export async function replyAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v) => { await reply(v.user.id, str(fd, 'id'), str(fd, 'body')); revalidatePath('/app/inbox'); return { ok: 'Sent.' } })
}
export async function statusAction(fd: FormData): Promise<void> {
  await asViewer(async (v) => { await setStatus(v.user.id, str(fd, 'id'), str(fd, 'status') === 'closed' ? 'closed' : 'open'); revalidatePath('/app/inbox') })
}
