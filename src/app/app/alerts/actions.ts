'use server'
import { revalidatePath } from 'next/cache'
import { asViewer, str } from '@/app/_lib'
import { acknowledgeAlert, resolveAlert } from '@/server/alerts'
import type { FormState } from '@/components/ui/form'

export async function acknowledgeAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (_v, p) => {
    await acknowledgeAlert(p, str(fd, 'id'), str(fd, 'note'))
    revalidatePath('/app', 'layout')
    return { ok: 'Acknowledged. The alert stays visible until the number is back inside the line.' }
  })
}

export async function resolveAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (_v, p) => {
    await resolveAlert(p, str(fd, 'id'), str(fd, 'note'))
    revalidatePath('/app', 'layout')
    return { ok: 'Resolved. If the breach is real, the next snapshot opens a new alert.' }
  })
}
