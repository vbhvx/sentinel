'use client'
import { useEffect } from 'react'
import { Button } from '@/components/ui/button'

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error.digest) }, [error])
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6">
      <h1 className="text-2xl font-semibold tracking-tight">Something broke on our side</h1>
      <p className="mt-2 text-sm text-muted">Your data is safe: every command is written to the log before it is acknowledged. Try again, and if it keeps happening quote this reference: <span className="num">{error.digest ?? 'none'}</span>.</p>
      <div className="mt-6"><Button onClick={reset}>Try again</Button></div>
    </main>
  )
}
