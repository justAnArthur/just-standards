import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { currentUser, githubReady } from '../src/auth/index.ts'
import { env } from '../src/env/index.ts'
import { counts, GENERAL_SAMPLE } from './_landing/data.ts'
import { Audiences, COMMON_FAQ, Close, Faq, Hero, How, Ledger, Shell, Standards } from './_landing/sections.tsx'
import './_landing/landing.css'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'just-standards: plausible isn’t professional',
  description:
    'just-standards checks every site, app and repo you run against written standards every night, and Claude Code fixes what fails as a pull request you review.',
}

export default async function Landing({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await currentUser(await headers())) redirect('/dashboard')
  const { error } = await searchParams
  const ready = githubReady(env())
  const total = counts()

  return (
    <Shell ready={ready}>
      <Hero
        headline="Plausible isn’t professional"
        lead="AI made it easy to ship a site, an app or a repo that looks finished. just-standards checks everything you run against written standards every night, and Claude Code fixes what fails as a pull request you review."
        numbers={
          <>
            <strong>{total.items}</strong> standards in <strong>{total.packs}</strong> packs · <strong>{total.must}</strong> must pass ·{' '}
            <span className="ls-nowrap">open source, MIT</span>
          </>
        }
        sample={GENERAL_SAMPLE}
        ready={ready}
        error={error}
      />
      <Ledger
        title="What a screenshot won’t show"
        lead="Each line in bold is one of the built-in standards. Next to it is what a quick look, a demo or a sign-off sees."
        lines={[
          { seen: 'The pages look complete', item: 'content/no-placeholder' },
          { seen: 'There’s a cookie banner', item: 'legal-eu/cookie-consent' },
          { seen: 'The link was shared in Slack', item: 'sharing/og-image' },
          { seen: 'Someone typed a wrong address', item: 'content/not-found' },
          { seen: 'The app works in the demo', item: 'security/headers' },
          { seen: 'The key was deleted last week', item: 'code-quality/secrets-history' },
        ]}
      />
      <Audiences />
      <How asset={GENERAL_SAMPLE.active.asset} />
      <Standards />
      <Faq entries={COMMON_FAQ} />
      <Close title="Ship work you’d sign" sample={GENERAL_SAMPLE} ready={ready} />
    </Shell>
  )
}
