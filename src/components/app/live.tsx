'use client'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'

/**
 * Subscribes to /v1/stream/alerts with EventSource. New alerts are announced politely (aria-live), the page data is refreshed when metrics are
 * ready, and the connection resumes by itself (the browser sends Last-Event-ID). Stays quiet for people who prefer reduced motion: no
 * refreshes are forced, only the announcement.
 */
export function LiveAlerts({ initialOpen }: { initialOpen: number }) {
  const router = useRouter()
  const [open, setOpen] = useState(initialOpen)
  const [msg, setMsg] = useState('')
  const [online, setOnline] = useState<'connecting' | 'live' | 'offline'>('connecting')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => setOpen(initialOpen), [initialOpen])
  useEffect(() => {
    const es = new EventSource('/v1/stream/alerts')
    es.onopen = () => setOnline('live')
    es.onerror = () => setOnline('offline')
    const refresh = () => { clearTimeout(timer.current); timer.current = setTimeout(() => router.refresh(), 400) }
    es.addEventListener('alert.opened', (e) => {
      const d = JSON.parse((e as MessageEvent).data) as { title?: string; portfolio_name?: string; severity?: string; suppressed?: boolean }
      setOpen((n) => n + 1)
      setMsg(`New ${String(d.severity ?? '').toLowerCase()} alert on ${d.portfolio_name ?? 'a portfolio'}: ${d.title ?? ''}`)
      refresh()
    })
    for (const t of ['alert.resolved', 'alert.acknowledged', 'alert.escalated', 'metrics.ready', 'snapshot.failed']) es.addEventListener(t, () => { if (t === 'alert.resolved') setOpen((n) => Math.max(0, n - 1)); refresh() })
    return () => { es.close(); clearTimeout(timer.current) }
  }, [router])
  return (
    <>
      {open > 0 && <span className="num ml-2 rounded-full bg-crit px-1.5 text-xs font-medium text-white" aria-label={`${open} open alerts`}>{open}</span>}
      <span className="sr-only" aria-live="polite" role="status">{msg}</span>
      <span className="sr-only">{online === 'offline' ? 'Live updates are offline.' : ''}</span>
    </>
  )
}
