import Link from 'next/link'
import { ActionForm, Field, Input } from '@/components/ui/form'
import { forgotAction, resetAction } from '../actions'

export const metadata = { title: 'Reset password' }

/** One address, two steps: without a token it asks for an e-mail; with the emailed token it sets the new password. */
export default async function ResetPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams
  if (!token) {
    return (
      <>
        <h1 className="text-2xl font-semibold tracking-tight">Reset your password</h1>
        <p className="mt-1 text-sm text-muted">Enter your email. If it has an account, you get a link that works once for 30 minutes.</p>
        <ActionForm action={forgotAction} submit="Send reset link" className="mt-6" keep>
          <Field label="Email" htmlFor="email"><Input id="email" name="email" type="email" autoComplete="email" required /></Field>
        </ActionForm>
        <p className="mt-6 text-sm text-muted"><Link href="/dev/mail" className="text-accent underline">Open the dev mailbox</Link> to read the message (nothing is sent over the internet). <Link href="/login" className="ml-1 underline">Back to log in</Link></p>
      </>
    )
  }
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Choose a new password</h1>
      <p className="mt-1 text-sm text-muted">This signs you out everywhere. You will log in again afterwards.</p>
      <ActionForm action={resetAction} submit="Set password" className="mt-6" keep>
        <input type="hidden" name="token" value={token} />
        <Field label="New password" htmlFor="password" hint="At least 8 characters."><Input id="password" name="password" type="password" autoComplete="new-password" required minLength={8} /></Field>
        <Field label="Repeat it" htmlFor="confirm"><Input id="confirm" name="confirm" type="password" autoComplete="new-password" required minLength={8} /></Field>
      </ActionForm>
    </>
  )
}
