import { redirect } from 'next/navigation'
import { requireViewer, signedInHome } from '@/server/session'

export const dynamic = 'force-dynamic'

/** /onboarding resumes at the step the user reached. */
export default async function Onboarding() {
  const v = await requireViewer({ allowUnfinishedOnboarding: true })
  if (v.user.onboarding_done) redirect((await signedInHome()) ?? '/login')
  redirect(`/onboarding/${Math.min(Math.max(v.user.onboarding_step, 1), 4)}`)
}
