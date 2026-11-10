'use server'
import { revalidatePath } from 'next/cache'
import { asViewer, str } from '@/app/_lib'
import { deleteClassification, upsertClassification } from '@/server/classifications'
import type { FormState } from '@/components/ui/form'

export async function saveClassificationAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (_v, p) => {
    await upsertClassification(p, {
      symbol: str(fd, 'symbol'),
      asset_class: str(fd, 'asset_class'),
      sector: str(fd, 'sector'),
      region: str(fd, 'region'),
    })
    revalidatePath('/app', 'layout')
    return { ok: 'Override saved. Affected snapshots were marked stale and recomputed.' }
  })
}

export async function deleteClassificationAction(fd: FormData): Promise<void> {
  await asViewer(async (_v, p) => {
    await deleteClassification(p, str(fd, 'id'))
    revalidatePath('/app', 'layout')
  })
}
