import Link from 'next/link'
import { OAuthButtons } from '@/components/app/oauth-buttons'
import { redirectIfSignedIn, safeNext } from '@/server/session'
import { LoginForm } from './login-form'

export const metadata = { title: 'Log in' }

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; reset?: string; oauth?: string }> }) {
  await redirectIfSignedIn()
  const sp = await searchParams
  const next = safeNext(sp.next, '')
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Log in</h1>
      {sp.reset && <p className="mt-3 rounded-md border border-ok/40 bg-ok-soft px-3 py-2 text-sm" role="status">Password changed and every session signed out. Log in with the new one.</p>}
      {sp.oauth && <p className="mt-3 rounded-md border border-crit/40 bg-crit-soft px-3 py-2 text-sm" role="alert">{sp.oauth === 'reactivate' ? 'That account is deactivated. Log in with your email and password to reactivate it.' : 'The provider sign-in could not be completed. Start again.'}</p>}
      {next && <p className="mt-3 break-all text-sm text-muted">Log in to continue to {next}.</p>}
      <LoginForm next={next} />
      <OAuthButtons label="Log in with" next={next} />
      <p className="mt-4 text-sm text-muted">New here? <Link href="/signup" className="text-accent underline">Create an account</Link>.</p>
    </>
  )
}
