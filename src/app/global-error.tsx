'use client'
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en"><body style={{ fontFamily: 'system-ui', padding: '3rem', maxWidth: 480, margin: '0 auto' }}>
      <h1>Trestle hit an unexpected error</h1>
      <p>Reload the page. Nothing you sent was lost: commands are logged before they are acknowledged.</p>
      <button onClick={reset}>Try again</button>
    </body></html>
  )
}
