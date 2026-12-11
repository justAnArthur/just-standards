// One page per audience: the general page's sections in that audience's words, packs and sample grid.
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { githubReady } from '../../../src/auth/index.ts'
import { env } from '../../../src/env/index.ts'
import { audience, AUDIENCES } from '../../_landing/audiences.ts'
import { packsCount } from '../../_landing/data.ts'
import { type LogLine, RunLog } from '../../_landing/run-log.tsx'
import { Audiences, COMMON_FAQ, Close, Faq, Fit, Hero, How, Ledger, Shell, Standards } from '../../_landing/sections.tsx'
import '../../_landing/landing.css'

export const dynamicParams = false
export const generateStaticParams = () => AUDIENCES.map(entry => ({ audience: entry.slug }))

type Params = { params: Promise<{ audience: string }> }

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const entry = audience((await params).audience)
  return entry ? { title: entry.title, description: entry.description } : {}
}

/** A fix run as the web app shows it, on the teams page. Sample lines, labelled so on the page. */
const RUN_LOG: LogLine[] = [
  { mark: '✕', tone: 'fail', text: 'Checked code-quality/lint-rules on API repo: fail' },
  { mark: '✓', text: 'Worktree .worktrees/std-lint-rules, dependencies installed from the lockfile' },
  { mark: '…', text: 'Claude Code reads the linter config and the recipe' },
  { mark: '?', tone: 'ask', text: null },
  { mark: '✓', text: 'Pull request opened, labelled std:code-quality/lint-rules; CI passed' },
  { mark: '✓', tone: 'pass', text: 'Checked on the pull request’s branch: pass' },
]

export default async function AudiencePage({ params }: Params) {
  const entry = audience((await params).audience)
  if (!entry) notFound()
  const ready = githubReady(env())
  const mine = packsCount(entry.packs)

  return (
    <Shell ready={ready}>
      <Hero
        crumb={entry.name}
        headline={entry.headline}
        lead={entry.lead}
        numbers={
          <>
            <strong>{mine.items}</strong> standards in the <strong>{mine.packs}</strong> packs that matter to you · <strong>{mine.must}</strong> must pass
          </>
        }
        sample={entry.sample}
        ready={ready}
        secondary={entry.slug === 'businesses' ? { label: 'See how it works', href: '#how' } : undefined}
      />
      <Ledger title="What a quick look won’t tell you" lead="Each line in bold is one of the built-in standards, checked every night." lines={entry.ledger} />
      <Fit
        title="How it fits your work"
        entries={entry.fit}
        after={
          entry.slug === 'teams' && (
            <RunLog
              caption="Sample fix run · API repo · sonnet-fixer"
              lines={RUN_LOG}
              ask={
                <>
                  Claude Code asks for <code>Bash(bun run build)</code>, which the preset doesn’t allow
                </>
              }
            />
          )
        }
      />
      <How asset={entry.sample.active.asset} />
      <Standards focus={entry.packs} />
      <Faq entries={[...entry.faq, ...COMMON_FAQ]} />
      <Audiences current={entry.slug} title="Also for" />
      <Close title={entry.close} sample={entry.sample} ready={ready} />
    </Shell>
  )
}
