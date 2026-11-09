import Link from 'next/link'
import { DOCS } from '@/lib/docs'

export const metadata = { title: 'Documentation' }

export default function DocsIndex() {
  return (
    <>
      <h1 className="text-4xl font-semibold tracking-tight">Documentation</h1>
      <p className="mt-3 max-w-xl text-lg leading-relaxed text-ink-2">The rules the engine follows, the API and the checks that back them.</p>
      <ul className="mt-8 divide-y divide-line border-y border-line">
        {DOCS.map((d) => <li key={d.slug}><Link href={`/docs/${d.slug}`} className="grid gap-1 py-4 hover:bg-surface sm:grid-cols-[14rem_1fr] sm:px-2"><span className="font-medium text-accent">{d.title}</span><span className="text-ink-2">{d.summary}</span></Link></li>)}
      </ul>
    </>
  )
}
