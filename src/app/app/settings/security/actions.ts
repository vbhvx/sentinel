'use server'
import { revalidatePath } from 'next/cache'
import { asViewer, str } from '@/app/_lib'
import { createApiKey, revokeApiKey } from '@/server/apikeys'
import { beginTotpSetup, changePassword, confirmTotpSetup, disableTotp, regenerateRecoveryCodes, revokeOtherSessions, revokeSession, setEmailOtp } from '@/server/identity'
import { createWebhook, deleteWebhook, sendTestEvent, setWebhookEnabled } from '@/server/webhooks'
import { WEBHOOK_EVENTS } from '@/server/events'
import { SCOPES } from '@/lib/plans'
import type { FormState } from '@/components/ui/form'

export async function beginTotpAction(_p: FormState, _fd: FormData): Promise<FormState> {
  return asViewer(async (v) => {
    const r = await beginTotpSetup(v.user)
    return { ok: 'Add this key to your authenticator app (time-based, 6 digits, 30 seconds), then enter the code below.', secret: `${r.secret}\n${r.uri}` }
  })
}
export async function confirmTotpAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v) => {
    const codes = await confirmTotpSetup(v.user, str(fd, 'code'))
    revalidatePath('/app/settings/security')
    return { ok: 'Two-factor is on.', codes }
  })
}
export async function disableTotpAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v) => { await disableTotp(v.user, str(fd, 'password')); revalidatePath('/app/settings/security'); return { ok: 'Two-factor is off.' } })
}
export async function regenCodesAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v) => ({ ok: 'New recovery codes. The old ones no longer work.', codes: await regenerateRecoveryCodes(v.user, str(fd, 'password')) }))
}
export async function emailOtpAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v) => {
    const on = fd.get('enable') === '1'
    await setEmailOtp(v.user, on, str(fd, 'password'))
    revalidatePath('/app/settings/security')
    return { ok: on ? 'Emailed codes are on as a second step.' : 'Emailed codes are off.' }
  })
}
export async function changePasswordAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v) => {
    if (str(fd, 'next') !== str(fd, 'confirm')) return { error: 'The new passwords do not match.' }
    await changePassword(v.user, str(fd, 'current'), str(fd, 'next'), v.sessionId)
    return { ok: 'Password changed. Other sessions were signed out.' }
  })
}
export async function revokeSessionAction(fd: FormData): Promise<void> {
  await asViewer(async (v) => { await revokeSession(str(fd, 'id'), v.user.id); revalidatePath('/app/settings/security') })
}
export async function revokeOthersAction(): Promise<void> {
  await asViewer(async (v) => { await revokeOtherSessions(v.user.id, v.sessionId); revalidatePath('/app/settings/security') })
}
export async function createKeyAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v) => {
    const scopes = SCOPES.filter((x) => fd.get(`scope_${x}`) === 'on')
    const { key } = await createApiKey(v.user, v.ws.id, str(fd, 'name'), scopes, str(fd, 'password'), str(fd, 'expires') ? Number(str(fd, 'expires')) : undefined)
    revalidatePath('/app/settings/security')
    return { ok: 'Copy the key now. It is shown once and only a hash is stored.', secret: key }
  })
}
export async function revokeKeyAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (v) => {
    await revokeApiKey(v.user, v.ws.id, str(fd, 'id'), str(fd, 'password'))
    revalidatePath('/app/settings/security')
    return { ok: 'Key revoked.' }
  })
}

export async function createWebhookAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asViewer(async (_v, p) => {
    const events = WEBHOOK_EVENTS.filter((e) => fd.get(`ev_${e}`) === 'on')
    const { secret } = await createWebhook(p, { url: str(fd, 'url'), events })
    revalidatePath('/app/settings/security')
    return { ok: 'Webhook created. Copy the signing secret now; it is shown once.', secret: secret ?? undefined }
  })
}
export async function toggleWebhookAction(fd: FormData): Promise<void> {
  await asViewer(async (_v, p) => {
    await setWebhookEnabled(p, str(fd, 'id'), fd.get('enable') === '1')
    revalidatePath('/app/settings/security')
  })
}
export async function testWebhookAction(fd: FormData): Promise<void> {
  await asViewer(async (_v, p) => {
    await sendTestEvent(p, str(fd, 'id'))
    revalidatePath('/app/settings/security')
  })
}
export async function deleteWebhookAction(fd: FormData): Promise<void> {
  await asViewer(async (_v, p) => {
    await deleteWebhook(p, str(fd, 'id'))
    revalidatePath('/app/settings/security')
  })
}
