import Link from 'next/link'
import { DOCS } from '@/lib/docs'

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto grid max-w-[1180px] grid-cols-[minmax(0,1fr)] gap-10 px-5 pb-20 pt-12 md:grid-cols-[220px_minmax(0,1fr)]">
      <nav aria-label="Documentation" className="md:sticky md:top-6 md:self-start">
        <p className="mb-2 text-sm font-semibold">Documentation</p>
        <ul className="flex gap-4 overflow-x-auto md:block md:space-y-1">
          {DOCS.map((d) => <li key={d.slug}><Link href={`/docs/${d.slug}`} className="block whitespace-nowrap rounded py-1 text-sm text-ink-2 hover:text-ink">{d.title}</Link></li>)}
        </ul>
      </nav>
      <div className="min-w-0">{children}</div>
    </div>
  )
}
