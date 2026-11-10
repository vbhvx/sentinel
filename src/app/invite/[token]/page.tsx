import Link from 'next/link'
import { redirect } from 'next/navigation'
import { LinkButton } from '@/components/ui/button'
import { ActionForm } from '@/components/ui/form'
import { getSession, signedInHome } from '@/server/session'
import { previewInvite } from '@/server/workspaces'
import { acceptInviteAction } from './actions'

export const metadata = { title: 'Invitation' }
export const dynamic = 'force-dynamic'

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const inv = await previewInvite(token)
  const s = await getSession()
  const home = (await signedInHome()) ?? '/login'
  if (!s) redirect(`/login?next=${encodeURIComponent(`/invite/${token}`)}`)
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6">
      <Link href={home} className="mb-8 text-lg font-semibold tracking-tight">Sentinel</Link>
      {!inv ? (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">This invitation does not work</h1>
          <p className="mt-2 text-sm text-muted">It may be used, revoked or expired. Ask the workspace admin for a new one.</p>
          <div className="mt-6"><LinkButton href={home}>Go to the dashboard</LinkButton></div>
        </>
      ) : (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">Join {inv.workspace_name}</h1>
          <p className="mt-2 text-sm text-muted">You are invited as <b>{inv.role}</b>, sent to {inv.email}. You are signed in as {s.user.email}.</p>
          <ActionForm action={acceptInviteAction} submit="Accept invitation" className="mt-6"><input type="hidden" name="token" value={token} /></ActionForm>
        </>
      )}
    </main>
  )
}
