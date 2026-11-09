'use server'
import { redirect } from 'next/navigation'
import { AppError } from '@/server/errors'
import { env } from '@/server/env'
import { completeMfa, issueOAuthCode, isOAuthProvider, logIn, requestPasswordReset, resetPassword, resolveSession, sendEmailOtp, signUp } from '@/server/identity'
import { cookies } from 'next/headers'
import { SESSION_COOKIE, safeNext, setSessionCookie, signedInHome } from '@/server/session'
import { asGuest, str } from '@/app/_lib'
import type { FormState } from '@/components/ui/form'

/** After a password login the cookie is not set yet in this request, so ask the session what the home page is. */
async function homeAfter(token: string): Promise<string> {
  const s = await resolveSession(token)
  if (!s) return '/login'
  return s.user.onboarding_done ? '/app' : '/onboarding'
}

export async function signUpAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asGuest(async (ctx) => {
    const r = await signUp({ name: str(fd, 'name'), email: str(fd, 'email'), password: str(fd, 'password'), plan: str(fd, 'plan') || null }, ctx)
    await setSessionCookie(r.sessionToken, new Date(Date.now() + 30 * 86_400_000))
    return { redirect: '/onboarding' }
  })
}

export interface LoginState extends FormState { reactivate?: boolean }

export async function loginAction(_p: LoginState, fd: FormData): Promise<LoginState> {
  const out = await asGuest(async (ctx) => {
    const next = safeNext(str(fd, 'next'), '')
    const r = await logIn(str(fd, 'email'), str(fd, 'password'), ctx, { reactivate: fd.get('reactivate') === '1' })
    if (r.kind === 'reactivate') return { reactivate: true, error: r.user.status === 'delete_pending' ? 'This account is scheduled for deletion. Reactivate it to cancel the deletion.' : 'This account is deactivated. You can reactivate it now.' } as LoginState
    if (r.kind === 'mfa') {
      await setSessionCookie(r.token, new Date(Date.now() + 15 * 60_000))
      return { redirect: `/verify-otp${next ? `?next=${encodeURIComponent(next)}` : ''}` }
    }
    await setSessionCookie(r.token, new Date(Date.now() + 30 * 86_400_000))
    return { redirect: next || (await homeAfter(r.token)) }
  })
  return out as LoginState
}

export async function otpAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asGuest(async () => {
    const s = await resolveSession((await cookies()).get(SESSION_COOKIE)?.value)
    if (!s || !s.mfaPending) return { redirect: '/login' }
    const ok = await completeMfa(s.id, s.user, str(fd, 'code'))
    if (!ok) return { error: 'That code did not work. Try again, or use a recovery code.' }
    await setSessionCookie((await cookies()).get(SESSION_COOKIE)!.value, new Date(Date.now() + 30 * 86_400_000))
    return { redirect: safeNext(str(fd, 'next'), '') || (await signedInHome()) || '/' }
  })
}

export async function emailOtpAction(_p: FormState, _fd: FormData): Promise<FormState> {
  return asGuest(async () => {
    const s = await resolveSession((await cookies()).get(SESSION_COOKIE)?.value)
    if (!s || !s.mfaPending) return { redirect: '/login' }
    if (!s.user.email_otp_enabled) throw new AppError('BAD_REQUEST', 'Emailed codes are not turned on for this account.')
    await sendEmailOtp(s.user)
    return { ok: 'Code sent. Open the dev mailbox to read it.' }
  })
}

export async function forgotAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asGuest(async (ctx) => {
    await requestPasswordReset(str(fd, 'email'), ctx)
    return { ok: 'If that address has an account, a reset link is on its way. In this build it lands in the dev mailbox.' }
  })
}

export async function resetAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asGuest(async (ctx) => {
    if (str(fd, 'password') !== str(fd, 'confirm')) return { error: 'The two passwords do not match.' }
    await resetPassword(str(fd, 'token'), str(fd, 'password'), ctx)
    return { redirect: '/login?reset=1' }
  })
}

export async function leaveOtpAction(): Promise<void> {
  const t = (await cookies()).get(SESSION_COOKIE)?.value
  if (t) (await cookies()).delete(SESSION_COOKIE)
  redirect('/login')
}

/** The simulated provider's consent screen was submitted: issue the one-time code (bound to the PKCE challenge) and send the browser to the callback. */
export async function simulatedOAuthAction(_p: FormState, fd: FormData): Promise<FormState> {
  return asGuest(async () => {
    if (env().DEV_MAILBOX !== '1') throw new AppError('NOT_FOUND', 'Not available.')
    const provider = str(fd, 'provider')
    if (!isOAuthProvider(provider)) throw new AppError('BAD_REQUEST', 'Unknown provider.')
    const state = str(fd, 'state')
    const code = await issueOAuthCode(provider, state, str(fd, 'code_challenge'), str(fd, 'email'), str(fd, 'name'))
    return { go: `/oauth/${provider}/callback?${new URLSearchParams({ code, state })}` }
  })
}
