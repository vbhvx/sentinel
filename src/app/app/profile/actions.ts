'use server'
import { revalidatePath } from 'next/cache'
import { asViewer, str } from '@/app/_lib'
import { updateProfile } from '@/server/identity'
import type { FormState } from '@/components/ui/form'

export async function saveProfileAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v) => {
    await updateProfile(v.user.id, { name: str(fd, 'name'), org_name: str(fd, 'org_name'), role_title: str(fd, 'role_title') as never, use_case: str(fd, 'use_case') as never })
    revalidatePath('/', 'layout')
    return { ok: 'Saved.' }
  })
}
