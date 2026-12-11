// One page per audience: the general page's sections in that audience's words, sample page, packs and questions.
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { githubReady } from '../../../src/auth/index.ts'
import { env } from '../../../src/env/index.ts'
import { audience, AUDIENCES } from '../../_landing-v5/audiences.ts'
import { Middle } from '../../_landing-v5/middle.tsx'
import { Audiences, COMMON_FAQ, Close, Faq, Hero, How, Shell, Standards } from '../../_landing-v5/sections.tsx'

export const dynamicParams = false
export const generateStaticParams = () => AUDIENCES.map(entry => ({ audience: entry.slug }))

type Params = { params: Promise<{ audience: string }> }

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const entry = audience((await params).audience)
  return entry ? { title: entry.title, description: entry.description } : {}
}

export default async function AudiencePage({ params }: Params) {
  const entry = audience((await params).audience)
  if (!entry) notFound()

  return (
    <Shell ready={githubReady(env())}>
      <Hero crumb={entry.name} headline={entry.headline} lead={entry.lead} sample={entry.sample} cli={entry.cli} />
      <How compact />
      <Middle data={entry.middle} />
      <Standards first={entry.packs} />
      <Faq entries={[...entry.faq, ...COMMON_FAQ.slice(0, 2)]} />
      <Audiences current={entry.slug} />
      <Close title={entry.close} cli={entry.cli} />
    </Shell>
  )
}
