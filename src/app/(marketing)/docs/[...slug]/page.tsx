import { notFound } from 'next/navigation'
import { DocBlocks } from '@/components/marketing/doc-render'
import { DOCS, docBySlug } from '@/lib/docs'

export function generateStaticParams() {
  return DOCS.map((d) => ({ slug: [d.slug] }))
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string[] }> }) {
  const d = docBySlug((await params).slug.join('/'))
  return { title: d?.title ?? 'Documentation' }
}

export default async function DocPageView({ params }: { params: Promise<{ slug: string[] }> }) {
  const { slug } = await params
  const d = slug.length === 1 ? docBySlug(slug[0]!) : undefined
  if (!d) notFound()
  const i = DOCS.indexOf(d)
  return (
    <article>
      <h1 className="text-4xl font-semibold tracking-tight">{d.title}</h1>
      <p className="mt-3 max-w-xl text-lg text-ink-2">{d.summary}</p>
      <div className="mt-8"><DocBlocks blocks={d.blocks} /></div>
      <nav aria-label="Pages" className="mt-12 flex justify-between border-t border-line pt-4 text-sm">
        {i > 0 ? <a className="text-accent underline" href={`/docs/${DOCS[i - 1]!.slug}`}>&larr; {DOCS[i - 1]!.title}</a> : <span />}
        {i < DOCS.length - 1 ? <a className="text-accent underline" href={`/docs/${DOCS[i + 1]!.slug}`}>{DOCS[i + 1]!.title} &rarr;</a> : <span />}
      </nav>
    </article>
  )
}
