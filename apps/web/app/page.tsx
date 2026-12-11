import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { currentUser, githubReady } from '../src/auth/index.ts'
import { env } from '../src/env/index.ts'
import { GENERAL_SAMPLE } from './_landing-v5/audiences.ts'
import { Audiences, COMMON_FAQ, Close, Faq, Hero, How, Shell, Standards } from './_landing-v5/sections.tsx'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'just-standards: plausible isn’t professional',
  description:
    'AI made it easy to ship work that looks finished. just-standards checks every site, app and repo you run against written standards every night, and fixes what fails for you to approve.',
}

export default async function Landing({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await currentUser(await headers())) redirect('/dashboard')
  const { error } = await searchParams

  return (
    <Shell ready={githubReady(env())}>
      <Hero
        headline="Plausible isn’t professional"
        lead="AI made it easy to ship a website, an app or code that looks finished. just-standards checks everything you run against written standards every night, and fixes what fails for you to approve."
        sample={GENERAL_SAMPLE}
        error={error}
      />
      <Audiences />
      <How />
      <Standards />
      <Faq entries={COMMON_FAQ} />
      <Close title="Ship work you’d sign" />
    </Shell>
  )
}
