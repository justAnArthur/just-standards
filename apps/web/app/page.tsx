import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { currentUser, githubReady } from '../src/auth/index.ts'
import { env } from '../src/env/index.ts'
import { GENERAL_SAMPLE } from './_landing-v5/audiences.ts'
import { Audiences, COMMON_FAQ, Close, Faq, Hero, How, Shell, Standards } from './_landing-v5/sections.tsx'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'just-standards: looking finished isn’t enough',
  description:
    'AI makes it easy to ship work that looks finished. just-standards checks your websites, apps and code against written standards every night, then sends a fix for each problem for you to approve.',
}

export default async function Landing({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await currentUser(await headers())) redirect('/dashboard')
  const { error } = await searchParams

  return (
    <Shell ready={githubReady(env())}>
      <Hero
        headline="Looking finished isn’t enough"
        lead="AI makes it easy to ship work that looks finished. just‑standards checks your websites, apps and code against written standards every night, then sends a fix for each problem for you to approve."
        sample={GENERAL_SAMPLE}
        error={error}
      />
      <Audiences />
      <How />
      <Standards />
      <Faq entries={COMMON_FAQ} />
      <Close title="Finished, not just finished-looking" />
    </Shell>
  )
}
