import { env } from '@/server/env'

/**
 * Google and GitHub sign-in (authorisation code with PKCE). This build has no real OAuth clients, so the buttons lead to a simulated provider screen
 * (only while the dev mailbox is on) and say so; with it off they are disabled and explain why. Linking is by verified email only.
 */
export function OAuthButtons({ label, next = '' }: { label: string; next?: string }) {
  const on = env().DEV_MAILBOX === '1'
  const cls = 'inline-flex h-10 flex-1 items-center justify-center rounded-md border border-line-strong bg-surface px-3 text-sm font-medium hover:bg-surface-2'
  const q = next ? `?next=${encodeURIComponent(next)}` : ''
  return (
    <div className="mt-6" role="group" aria-label="Sign in with a provider">
      <p className="mb-2 text-center text-xs text-muted">or</p>
      <div className="flex gap-2">
        {(['google', 'github'] as const).map((p) => on
          // a full navigation: the route sets cookies and redirects
          ? <a key={p} href={`/oauth/${p}/start${q}`} className={cls}>{label} {p === 'google' ? 'Google' : 'GitHub'}</a>
          : <span key={p} aria-disabled="true" className={`${cls} cursor-not-allowed opacity-60`}>{label} {p === 'google' ? 'Google' : 'GitHub'}</span>)}
      </div>
      <p className="mt-2 text-xs text-muted">{on ? 'Opens a simulated provider screen: this build never contacts Google or GitHub. Provider accounts count as verified.' : 'Not configured in this deployment.'}</p>
    </div>
  )
}
